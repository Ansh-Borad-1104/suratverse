// Police.jsx — patrol cars, the observation window, and the wanted system.
//
// Behaviour
//   1. Patrol — MAX_POLICE cars drive lane paths sampled from the road network
//      (the same lane data the AI traffic uses), so they stay on real roads.
//   2. Observe — the player's vehicles report traffic offences into
//      `runtime.offenceQueue` (speeding, red light, wrong side). Any officer
//      within WITNESS_RADIUS of the offence consumes it, raises the wanted level
//      and flashes a warning.
//   3. Warn, then chase — after WARN_DELAY seconds of being spotted, the nearest
//      officers switch to pursuit: they steer straight at the player's vehicle
//      and close in, stopping a few metres away (no shooting, no ramming).
//   4. Give up — once the player is further than LOSE_RADIUS for LOSE_DELAY
//      seconds, pursuit ends and the officers return to patrol while the wanted
//      level decays (see `useGame.tick`).
//
// Everything runs on the shared Rapier world (each car is a kinematic body) and
// every state transition is written to the game store so the HUD can show the
// wanted level, the offence count and the warning banner.

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { CuboidCollider, RigidBody } from '@react-three/rapier'
import { CarMesh } from '../player/Vehicles.jsx'
import { terrainHeight } from '../world/terrain.js'
import { ensureRoadNet } from '../game/worldData.js'
import { sampleLane } from '../game/roadnet.js'
import { resolveMove } from '../game/collide.js'
import { runtime, useGame, MAX_POLICE, START, OFFENCE } from '../store/game.js'

const WITNESS_RADIUS = 900 // an officer within 900 m sees the offence
const WARN_DELAY = 3.5 // seconds of warning before the chase starts
const CHASE_SPEED = 27
const PATROL_SPEED = 11
const LOSE_RADIUS = 650
const LOSE_DELAY = 9

const _q = new THREE.Quaternion()
const _euler = new THREE.Euler()
const _out = { x: 0, z: 0 }

export default function Police() {
  const cars = useRef([])
  const groupRefs = useRef([])
  const bodyRefs = useRef([])
  const beaconRefs = useRef([])
  const timer = useRef(0)
  const seenTimer = useRef(0)
  const lostTimer = useRef(0)

  // --- spawn patrol cars on the lanes nearest the player -------------------
  useEffect(() => {
    let alive = true
    ensureRoadNet(2600).then((net) => {
      if (!alive || !net || !net.lanes.length) return
      // Lanes closest to the start first, so officers are in the opening view.
      const ranked = net.lanes
        .map((lane) => {
          let best = Infinity
          let bestS = 0
          for (let s = 0; s <= lane.length; s += 15) {
            const p = sampleLane(lane, s)
            const d = Math.hypot(p.x - START.x, p.z - START.z)
            if (d < best) {
              best = d
              bestS = s
            }
          }
          return { lane, best, bestS }
        })
        .sort((a, b) => a.best - b.best)
        .slice(0, MAX_POLICE)

      cars.current = ranked.map((entry, i) => {
        const s = Math.max(0, Math.min(entry.lane.length, entry.bestS + i * 12))
        const p = sampleLane(entry.lane, s, _out)
        return {
          lane: entry.lane,
          s,
          dir: 1,
          speed: PATROL_SPEED,
          x: p.x,
          z: p.z,
          heading: Math.atan2(p.tx, p.tz),
          state: 'patrol',
          spotted: false,
        }
      })
      console.info('[police] officers', cars.current.length, 'on patrol')
    })
    return () => {
      alive = false
    }
  }, [])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt || 0.016, 0.05)
    const list = cars.current
    if (!list.length) return
    const store = useGame.getState()
    const playerPos = runtime.playerPos

    // --- 1. consume reported offences ------------------------------------
    let processed = 0
    while (runtime.offenceQueue.length && processed < 8) {
      const offence = runtime.offenceQueue.shift()
      processed++
      // Is an officer close enough to have witnessed it?
      let witnessed = false
      let nearest = null
      let nearestD = Infinity
      for (const car of list) {
        const d = Math.hypot(car.x - playerPos.x, car.z - playerPos.z)
        if (d < nearestD) {
          nearestD = d
          nearest = car
        }
        if (d < WITNESS_RADIUS) witnessed = true
      }
      if (witnessed && nearest) {
        nearest.state = 'alert'
        nearest.spotted = true
        seenTimer.current = 0
        store.raiseWanted(offence.kind)
      }
    }

    // --- 2. chase / give-up bookkeeping ----------------------------------
    const wanted = useGame.getState().wanted
    let anyChasing = false
    let anySpotted = false
    let closest = Infinity
    for (const car of list) {
      const d = Math.hypot(car.x - playerPos.x, car.z - playerPos.z)
      closest = Math.min(closest, d)
      if (car.state === 'chase') anyChasing = true
      if (car.spotted) anySpotted = true
    }

    if (wanted > 0 && closest < WITNESS_RADIUS) {
      seenTimer.current += dt
      if (seenTimer.current > WARN_DELAY) {
        // Everyone nearby joins the pursuit.
        for (const car of list) {
          const d = Math.hypot(car.x - playerPos.x, car.z - playerPos.z)
          if (d < 1400) car.state = 'chase'
        }
      }
    } else if (wanted <= 0) {
      seenTimer.current = 0
      for (const car of list) if (car.state !== 'patrol') car.state = 'patrol'
    }

    if (anyChasing && closest > LOSE_RADIUS) {
      lostTimer.current += dt
      if (lostTimer.current > LOSE_DELAY) {
        for (const car of list) {
          car.state = 'patrol'
          car.spotted = false
        }
        lostTimer.current = 0
        store.clearWanted()
      }
    } else {
      lostTimer.current = 0
    }

    // Store tick at ~4 Hz (decay + HUD flags).
    timer.current += dt
    if (timer.current > 0.25) {
      store.tick(timer.current, { spotted: anySpotted, chase: anyChasing })
      timer.current = 0
    }

    // --- 3. drive ---------------------------------------------------------
    const tmp = { x: 0, z: 0, tx: 0, tz: 0 }
    for (let i = 0; i < list.length; i++) {
      const car = list[i]
      const isChase = car.state === 'chase'
      const distToPlayer = Math.hypot(car.x - playerPos.x, car.z - playerPos.z)

      if (isChase) {
        // Pursuit: steer straight at the player, brake inside 9 m.
        const dx = playerPos.x - car.x
        const dz = playerPos.z - car.z
        const targetHeading = Math.atan2(dx, dz)
        let diff = targetHeading - car.heading
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        car.heading += Math.max(-2.4 * dt, Math.min(2.4 * dt, diff))
        const wanted = distToPlayer > 9 ? CHASE_SPEED : 0
        car.speed += (wanted - car.speed) * Math.min(1, dt * 2)
      } else {
        // Patrol: ride the lane exactly, so an officer never drifts off the
        // road while the player is looking the other way.
        car.speed += (PATROL_SPEED - car.speed) * Math.min(1, dt * 1.5)
        car.s += car.speed * dt * car.dir
        if (car.s > car.lane.length || car.s < 0) {
          car.s = Math.max(0, Math.min(car.lane.length, car.s))
          car.dir *= -1
        }
        sampleLane(car.lane, car.s, tmp)
        const targetHeading = Math.atan2(tmp.tx * car.dir, tmp.tz * car.dir)
        let diff = targetHeading - car.heading
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        car.heading += Math.max(-1.6 * dt, Math.min(1.6 * dt, diff))
        car.x = tmp.x
        car.z = tmp.z
      }

      if (isChase) {
        const step = car.speed * dt
        const fx = Math.sin(car.heading)
        const fz = Math.cos(car.heading)
        resolveMove(car.x, car.z, fx * step, fz * step, 1.6, _out)
        car.x = _out.x
        car.z = _out.z
      }
      const y = terrainHeight(car.x, car.z) + 0.35

      // The RigidBody owns the world transform; the visual group stays at the
      // body's local origin (setting both would apply the offset twice).
      const g = groupRefs.current[i]
      if (g && !g.userData.localised) {
        g.position.set(0, 0, 0)
        g.rotation.set(0, 0, 0)
        g.userData.localised = true
      }
      const body = bodyRefs.current[i]
      if (body) {
        body.setNextKinematicTranslation({ x: car.x, y: y + 0.4, z: car.z })
        _euler.set(0, car.heading, 0)
        _q.setFromEuler(_euler)
        body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
      }

      if (!runtime.police[i]) runtime.police[i] = {}
      const rec = runtime.police[i]
      rec.x = car.x
      rec.z = car.z
      rec.heading = car.heading
      rec.chasing = isChase
    }

    // --- 4. beacons -------------------------------------------------------
    const blink = (performance.now() % 700) < 350
    for (let i = 0; i < beaconRefs.current.length; i++) {
      const pair = beaconRefs.current[i]
      if (!pair) continue
      const chasing = list[i] && list[i].state === 'chase'
      const speed = chasing ? 1200 : 700
      const on = (performance.now() % speed) < speed / 2
      if (pair[0] && pair[0].material) pair[0].material.emissiveIntensity = on ? 4 : 0.2
      if (pair[1] && pair[1].material) pair[1].material.emissiveIntensity = on ? 0.2 : 4
    }
    void blink
  })

  return (
    <group>
      {Array.from({ length: MAX_POLICE }).map((_, i) => (
        <RigidBody
          key={i}
          ref={(r) => {
            bodyRefs.current[i] = r
          }}
          type="kinematicPosition"
          colliders={false}
          position={[START.x + i * 6, 2, START.z]}
        >
          <CuboidCollider args={[0.95, 0.7, 2.15]} />
          <group
            ref={(g) => {
              groupRefs.current[i] = g
            }}
          >
            <CarMesh color="#1d2b44" police />
            {/* Beacon pair, animated in the frame loop. */}
            <group position={[0, 1.46, -0.1]}>
              <mesh
                ref={(m) => {
                  const pair = beaconRefs.current[i] || (beaconRefs.current[i] = [])
                  pair[0] = m
                }}
              >
                <sphereGeometry args={[0.13, 10, 8]} />
                <meshStandardMaterial color="#ff2020" emissive="#ff2020" emissiveIntensity={3} toneMapped={false} />
              </mesh>
              <mesh
                position={[0.5, 0, 0]}
                ref={(m) => {
                  const pair = beaconRefs.current[i] || (beaconRefs.current[i] = [])
                  pair[1] = m
                }}
              >
                <sphereGeometry args={[0.13, 10, 8]} />
                <meshStandardMaterial color="#2050ff" emissive="#2050ff" emissiveIntensity={3} toneMapped={false} />
              </mesh>
            </group>
          </group>
        </RigidBody>
      ))}
    </group>
  )
}

export { WITNESS_RADIUS, WARN_DELAY }
