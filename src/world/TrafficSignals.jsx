// TrafficSignals.jsx — signalised junctions and AI traffic.
//
// Signals
//   Placed at the busiest crossings of major roads (src/game/roadnet.js finds
//   them from the OSM polylines and clusters the crossings into junctions).
//   Every signal runs the same cycle (green 9 s → amber 2.5 s → red 9 s) with a
//   per-signal offset, so a street of junctions flows instead of all turning
//   red at once. The state machine lives in `runtime.signals`, which is what the
//   player's red-light rule and the AI drivers read.
//
//   Rendering is instanced: one mesh for the poles, one for the heads and one
//   per lamp position. Lamp colours are per-instance colours on an unlit
//   material, so a red light is readable from a distance in daylight too.
//
// AI traffic
//   `MAX_AI_TRAFFIC` cars drive lane paths sampled from the road network, keep
//   to the left-hand lane, stop for red/amber signals ahead of them, and are
//   drawn with a single instanced mesh (one draw call for the whole fleet).
//   Cars further than 1.2 km from the player are frozen and scaled away, which
//   caps the cost no matter how long the drive goes on.

import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { terrainHeight } from './terrain.js'
import { ensureRoadNet } from '../game/worldData.js'
import { nearestRoad, sampleLane } from '../game/roadnet.js'
import { runtime, MAX_AI_TRAFFIC, START } from '../store/game.js'

// Signal cycle timings (seconds).
const GREEN = 9
const AMBER = 2.5
const RED = 9
const CYCLE = GREEN + AMBER + RED

// How many junctions get a signal, and how far from the player they exist.
const MAX_SIGNALS = 18
const SIGNAL_RADIUS = 1500

// Signals are drawn a little larger than life (the heads are ~2.4 m tall) so a
// red light still reads as a red dot from 150+ m away down the street.
const POLE_H = 7.6
const HEAD_Y = 6.8
const LAMP_OFFSET = 0.34
const LAMP_GAP = 0.74
const VERGE = 1.6 // metres from the kerb to the pole

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _pos = new THREE.Vector3()
const _scale = new THREE.Vector3(1, 1, 1)
const _euler = new THREE.Euler()
const _color = new THREE.Color()

/** Phase of a signal given its index (offset) and elapsed time. */
function phaseAt(index, t) {
  const local = (t + index * 2.6) % CYCLE
  if (local < GREEN) return 'green'
  if (local < GREEN + AMBER) return 'amber'
  return 'red'
}

export default function TrafficSignals() {
  const [signals, setSignals] = useState([])
  const poleRef = useRef()
  const headRef = useRef()
  const lampRefs = [useRef(), useRef(), useRef()]

  // --- junction selection --------------------------------------------------
  useEffect(() => {
    let alive = true
    ensureRoadNet(2600).then((net) => {
      if (!alive || !net) return
      const picked = net.intersections
        .filter((p) => Math.hypot(p.x - START.x, p.z - START.z) < SIGNAL_RADIUS)
        .slice(0, MAX_SIGNALS)
        .map((p, i) => {
          // Stand the pole on the verge, not in the middle of the crossing:
          // step sideways off the road centreline by half its width.
          const near = nearestRoad(p.x, p.z, 40)
          const half = (near?.width || 12) / 2 + VERGE
          const px = near ? -near.tz : 1
          const pz = near ? near.tx : 0
          const x = p.x + px * half
          const z = p.z + pz * half
          return {
            x,
            z,
            index: i,
            // The head faces back across the road so drivers see it head-on.
            yaw: Math.atan2(-px, -pz),
            baseY: terrainHeight(x, z),
            state: 'red',
          }
        })
      runtime.signals = picked
      setSignals(picked)
      console.info('[signals]', picked.length, 'junctions within', SIGNAL_RADIUS, 'm')
    })
    return () => {
      alive = false
    }
  }, [])

  // --- static instance transforms -----------------------------------------
  useEffect(() => {
    if (!signals.length) return
    const pole = poleRef.current
    const head = headRef.current
    const fwdX = Math.sin
    if (pole) {
      signals.forEach((s, i) => {
        _pos.set(s.x, s.baseY + POLE_H / 2, s.z)
        _q.identity()
        _scale.set(1, 1, 1)
        _m.compose(_pos, _q, _scale)
        pole.setMatrixAt(i, _m)
      })
      pole.count = signals.length
      pole.instanceMatrix.needsUpdate = true
    }
    if (head) {
      signals.forEach((s, i) => {
        _pos.set(s.x, s.baseY + HEAD_Y, s.z)
        _euler.set(0, s.yaw, 0)
        _q.setFromEuler(_euler)
        _m.compose(_pos, _q, _scale)
        head.setMatrixAt(i, _m)
      })
      head.count = signals.length
      head.instanceMatrix.needsUpdate = true
    }
    void fwdX
  }, [signals])

  // --- cycle + lamp colours ------------------------------------------------
  const elapsed = useRef(0)
  const lastPaint = useRef(-1)
  useFrame((_, rawDt) => {
    const list = runtime.signals
    if (!list.length) return
    elapsed.current += Math.min(rawDt || 0.016, 0.05)
    if (elapsed.current - lastPaint.current < 0.1) return
    lastPaint.current = elapsed.current

    for (let i = 0; i < list.length; i++) list[i].state = phaseAt(i, elapsed.current)

    for (let j = 0; j < 3; j++) {
      const mesh = lampRefs[j].current
      if (!mesh) continue
      for (let i = 0; i < list.length; i++) {
        const s = list[i]
        const on =
          (j === 0 && s.state === 'red') ||
          (j === 1 && s.state === 'amber') ||
          (j === 2 && s.state === 'green')
        if (!on) _color.setRGB(0.05, 0.05, 0.05)
        else if (j === 0) _color.setRGB(1.0, 0.1, 0.06)
        else if (j === 1) _color.setRGB(1.0, 0.6, 0.04)
        else _color.setRGB(0.1, 1.0, 0.32)
        mesh.setColorAt(i, _color)

        _pos.set(
          s.x + Math.sin(s.yaw) * LAMP_OFFSET,
          s.baseY + HEAD_Y - LAMP_GAP + (2 - j) * LAMP_GAP,
          s.z + Math.cos(s.yaw) * LAMP_OFFSET
        )
        _euler.set(0, s.yaw, 0)
        _q.setFromEuler(_euler)
        _m.compose(_pos, _q, _scale)
        mesh.setMatrixAt(i, _m)
      }
      mesh.count = list.length
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  })

  const poleGeo = useMemo(() => new THREE.CylinderGeometry(0.2, 0.26, POLE_H, 8), [])
  const headGeo = useMemo(() => new THREE.BoxGeometry(1.0, 2.5, 0.45), [])
  const lampGeo = useMemo(() => new THREE.SphereGeometry(0.28, 12, 10), [])
  const poleMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#3b4048', roughness: 0.55, metalness: 0.6 }),
    []
  )
  const headMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#1d2126', roughness: 0.6, metalness: 0.35 }),
    []
  )
  const lampMat = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), [])
  const cap = Math.max(MAX_SIGNALS, 1)

  return (
    <group>
      <instancedMesh ref={poleRef} args={[poleGeo, poleMat, cap]} castShadow frustumCulled={false} />
      <instancedMesh ref={headRef} args={[headGeo, headMat, cap]} castShadow frustumCulled={false} />
      {[0, 1, 2].map((j) => (
        <instancedMesh
          key={j}
          ref={lampRefs[j]}
          args={[lampGeo, lampMat, cap]}
          frustumCulled={false}
        />
      ))}
      <AITraffic count={MAX_AI_TRAFFIC} />
    </group>
  )
}

// --- AI traffic -------------------------------------------------------------

// One car silhouette: a lower body merged with a cabin, so a single instanced
// mesh can draw the whole fleet.
function makeCarGeometry() {
  const body = new THREE.BoxGeometry(1.8, 0.62, 4.1)
  body.translate(0, 0.5, 0)
  const cabin = new THREE.BoxGeometry(1.6, 0.55, 2.0)
  cabin.translate(0, 0.98, -0.15)
  return mergeGeometries([body, cabin], false)
}

const CAR_COLORS = ['#b8442f', '#2c4f7c', '#c8c2b4', '#2f3439', '#6d8f4e', '#8e5aa0', '#d8a13a', '#4a6b7a']

function AITraffic({ count }) {
  const meshRef = useRef()
  const cars = useRef([])
  const ready = useRef(false)
  const geo = useMemo(() => makeCarGeometry(), [])
  const mat = useMemo(
    () => new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.35 }),
    []
  )
  const tmp = useMemo(() => ({ x: 0, z: 0, tx: 0, tz: 0 }), [])

  useEffect(() => {
    let alive = true
    ensureRoadNet(2600).then((net) => {
      if (!alive || !net || !net.lanes.length) return
      // Only lanes within ~900 m of the player: that is where the fleet is
      // visible, and it keeps the AI cars on the streets you actually drive.
      const near = net.lanes
        .map((lane) => {
          let best = Infinity
          let bestS = 0
          for (let s = 0; s <= lane.length; s += 20) {
            const p = sampleLane(lane, s)
            const d = Math.hypot(p.x - START.x, p.z - START.z)
            if (d < best) {
              best = d
              bestS = s
            }
          }
          return { lane, best, bestS }
        })
        .filter((e) => e.best < 900)
        .sort((a, b) => a.best - b.best)
      const pool = near.length ? near : net.lanes.map((lane) => ({ lane, bestS: 0 }))

      const list = []
      for (let i = 0; i < count; i++) {
        const entry = pool[i % pool.length]
        const lane = entry.lane
        list.push({
          lane,
          s: Math.max(0, Math.min(lane.length, (entry.bestS || 0) + (i % 4) * 22)),
          speed: 9 + (i % 5) * 1.4,
          cruise: 9 + (i % 5) * 1.4,
          dir: 1,
        })
      }
      cars.current = list
      const mesh = meshRef.current
      if (mesh) {
        for (let i = 0; i < list.length; i++) {
          _color.set(CAR_COLORS[i % CAR_COLORS.length])
          mesh.setColorAt(i, _color)
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
      ready.current = true
      console.info('[traffic] AI cars', list.length)
    })
    return () => {
      alive = false
    }
  }, [count])

  useFrame((_, rawDt) => {
    const mesh = meshRef.current
    const list = cars.current
    if (!mesh || !ready.current || !list.length) return
    const dt = Math.min(rawDt || 0.016, 0.05)
    const playerPos = runtime.playerPos

    for (let i = 0; i < list.length; i++) {
      const car = list[i]
      sampleLane(car.lane, car.s, tmp)
      const dist = Math.hypot(tmp.x - playerPos.x, tmp.z - playerPos.z)

      // Far-away agents are frozen and hidden (performance budget).
      if (dist > 1200) {
        _m.makeScale(0, 0, 0)
        mesh.setMatrixAt(i, _m)
        const far = runtime.traffic[i]
        if (far) far.visible = false
        continue
      }

      // Red or amber ahead? Ease down to a stop before the junction.
      let limit = car.cruise
      const signals = runtime.signals
      for (let k = 0; k < signals.length; k++) {
        const sig = signals[k]
        const dx = sig.x - tmp.x
        const dz = sig.z - tmp.z
        const d = Math.hypot(dx, dz)
        if (d > 34) continue
        const ahead = (dx * tmp.tx + dz * tmp.tz) / (d || 1)
        if (ahead < 0.5) continue
        if (sig.state === 'red' || (sig.state === 'amber' && d < 14)) {
          limit = d < 9 ? 0 : Math.min(limit, d * 0.7)
        }
      }

      car.speed += (limit - car.speed) * Math.min(1, dt * 2.4)
      car.s += car.speed * dt * car.dir
      if (car.s > car.lane.length) {
        car.s = car.lane.length
        car.dir = -1
      } else if (car.s < 0) {
        car.s = 0
        car.dir = 1
      }

      sampleLane(car.lane, car.s, tmp)
      // Keep left, like the real Surat traffic.
      const off = 3.2
      const x = tmp.x + tmp.tz * off * car.dir
      const z = tmp.z - tmp.tx * off * car.dir
      const y = terrainHeight(x, z) + 0.1
      _pos.set(x, y, z)
      _euler.set(0, Math.atan2(tmp.tx * car.dir, tmp.tz * car.dir), 0)
      _q.setFromEuler(_euler)
      _m.compose(_pos, _q, _scale)
      mesh.setMatrixAt(i, _m)

      if (!runtime.traffic[i]) runtime.traffic[i] = {}
      const rec = runtime.traffic[i]
      rec.x = x
      rec.z = z
      rec.heading = _euler.y
      rec.speed = car.speed
      rec.visible = true
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[geo, mat, count]}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
}
