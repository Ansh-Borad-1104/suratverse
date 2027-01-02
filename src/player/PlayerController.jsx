// PlayerController.jsx — keyboard control, walking, and vehicle switching.
//
// Controls
//   W A S D / arrows   move (camera-relative on foot, steering when driving)
//   Shift              run on foot / full throttle
//   Space              brake (handbrake when driving)
//   1 / 2 / 3          on foot / bike / car
//   F                  enter the nearest vehicle, or get out of the one you are in
//
// The controller owns the input and the player capsule; the vehicles it mounts
// ({@link VehicleRig}) own their own driving simulation. Both write their world
// position into `runtime`, which is what the camera follows and the HUD reads.

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { CapsuleCollider, RigidBody } from '@react-three/rapier'
import { terrainHeight } from '../world/terrain.js'
import { blocked, resolveMove } from '../game/collide.js'
import { VehicleRig, VEHICLE_SPECS } from './Vehicles.jsx'
import { START, runtime, useGame } from '../store/game.js'
import { nearestRoad } from '../game/roadnet.js'
import { ensureRoadNet } from '../game/worldData.js'

const WALK_SPEED = 4.4
const RUN_SPEED = 8.2
const ENTER_RADIUS = 6.5

const _move = { x: 0, z: 0 }

export default function PlayerController() {
  const mode = useGame((s) => s.mode)
  const setMode = useGame((s) => s.setMode)
  const camera = useThree((s) => s.camera)

  const rigidRef = useRef()
  const avatarRef = useRef()
  const keys = useRef(new Set())
  // Shared with the vehicle rigs: they read this object every frame.
  const control = useRef({ throttle: 0, steer: 0, brake: 0 })

  const player = useRef({
    pos: new THREE.Vector3(START.x, 0, START.z),
    heading: 0,
    speed: 0,
  })

  // --- park the bikes on the road shoulder next to the player --------------
  // The spawn is deliberately on the verge (14 m from the centreline), so once
  // the road network is up the two vehicles are shifted onto the near lane
  // just ahead, where they are easy to walk up to.
  useEffect(() => {
    let alive = true
    ensureRoadNet(2600).then(() => {
      if (!alive) return
      const nr = nearestRoad(START.x, START.z, 60)
      if (!nr) return
      const nx = -nr.tz
      const nz = nr.tx
      // Which side of the road is the player standing on?
      const side = (START.x - nr.x) * nx + (START.z - nr.z) * nz > 0 ? 1 : -1
      const lateral = Math.max(1.2, nr.width / 2 - 1.7)
      // `along` runs down the street toward the junction (it is negative
      // because the lane tangent points the other way).
      const spot = (along, lat) => ({
        x: nr.x + nr.tx * along + nx * lat * side,
        z: nr.z + nr.tz * along + nz * lat * side,
      })
      const park = (kind, along) => {
        const p = spot(along, lateral)
        runtime.vehiclePos[kind].set(p.x, terrainHeight(p.x, p.z), p.z)
        runtime.vehicleHeading[kind] = Math.atan2(nr.tx, nr.tz)
      }
      park('bike', -8)
      park('car', -18)
      // Stand the player on the verge beside them, so the opening view is the
      // street rather than the middle of the block.
      const st = spot(-2, lateral + 3)
      player.current.pos.set(st.x, terrainHeight(st.x, st.z), st.z)
      player.current.heading = Math.atan2(nr.tx, nr.tz)
    })
    return () => {
      alive = false
    }
  }, [])

  // --- input ---------------------------------------------------------------
  useEffect(() => {
    const down = (e) => {
      if (e.repeat) return
      keys.current.add(e.code)
      const g = useGame.getState()
      if (e.code === 'Digit1') leaveVehicle()
      if (e.code === 'Digit2') tryEnter('bike', true)
      if (e.code === 'Digit3') tryEnter('car', true)
      if (e.code === 'KeyF') {
        if (g.mode === 'walk') {
          const near = nearestVehicle()
          if (near) tryEnter(near, false)
        } else {
          leaveVehicle()
        }
      }
    }
    const up = (e) => keys.current.delete(e.code)
    const blur = () => keys.current.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pressed = (codes) => codes.some((c) => keys.current.has(c))

  function nearestVehicle() {
    const p = player.current.pos
    let best = null
    let bestD = ENTER_RADIUS
    for (const kind of ['bike', 'car']) {
      const v = runtime.vehiclePos[kind]
      const d = Math.hypot(v.x - p.x, v.z - p.z)
      if (d < bestD) {
        bestD = d
        best = kind
      }
    }
    return best
  }

  function tryEnter(kind, force) {
    const g = useGame.getState()
    if (g.mode === kind) return
    const p = player.current.pos
    const v = runtime.vehiclePos[kind]
    const dist = Math.hypot(v.x - p.x, v.z - p.z)
    if (!force && dist > ENTER_RADIUS) return
    // Teleport the player next to the vehicle so leaving puts them beside it.
    if (force && dist > ENTER_RADIUS) {
      p.x = v.x + 2
      p.z = v.z + 2
    }
    setMode(kind)
  }

  function leaveVehicle() {
    const g = useGame.getState()
    if (g.mode === 'walk') return
    const v = runtime.vehiclePos[g.mode]
    // Step out on the left-hand side of the vehicle.
    const side = runtime.vehicleHeading[g.mode] + Math.PI / 2
    player.current.pos.set(v.x + Math.sin(side) * 2.2, 0, v.z + Math.cos(side) * 2.2)
    player.current.speed = 0
    setMode('walk')
  }
  // Keep the one-shot handlers available to the key listener above.
  useEffect(() => {
    // Dev handle: inspect the running simulation from the console.
    window.__suratGame = {
      runtime,
      tryEnter,
      leaveVehicle,
      nearestVehicle,
      mode: () => useGame.getState().mode,
      wanted: () => useGame.getState().wanted,
      offenses: () => useGame.getState().offenses,
      chase: () => useGame.getState().chase,
      spotted: () => useGame.getState().spotted,
      signals: () => runtime.signals,
      blocked: (x, z, r) => blocked(x, z, r),
    }
  })

  // --- simulation ----------------------------------------------------------
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt || 0.016, 0.05)

    // Camera-relative axes (the orbit camera keeps working: it only steers the
    // walking direction, never the driving direction).
    const forward = new THREE.Vector3()
    camera.getWorldDirection(forward)
    forward.y = 0
    forward.normalize()
    const right = new THREE.Vector3(forward.z, 0, -forward.x)

    const f = (pressed(['KeyW', 'ArrowUp']) ? 1 : 0) - (pressed(['KeyS', 'ArrowDown']) ? 1 : 0)
    const s = (pressed(['KeyD', 'ArrowRight']) ? 1 : 0) - (pressed(['KeyA', 'ArrowLeft']) ? 1 : 0)
    const running = pressed(['ShiftLeft', 'ShiftRight'])
    const braking = pressed(['Space'])

    control.current.throttle = f * (running ? 1 : 0.72)
    control.current.steer = s
    control.current.brake = braking ? 1 : 0

    // --- on foot -----------------------------------------------------------
    const st = player.current
    if (mode === 'walk') {
      if (f !== 0 || s !== 0) {
        const dir = new THREE.Vector3()
          .addScaledVector(forward, f)
          .addScaledVector(right, s)
          .normalize()
        const speed = running ? RUN_SPEED : WALK_SPEED
        resolveMove(st.pos.x, st.pos.z, dir.x * speed * dt, dir.z * speed * dt, 0.55, _move)
        st.pos.x = _move.x
        st.pos.z = _move.z
        const target = Math.atan2(dir.x, dir.z)
        let d = target - st.heading
        while (d > Math.PI) d -= Math.PI * 2
        while (d < -Math.PI) d += Math.PI * 2
        st.heading += d * Math.min(1, dt * 10)
        st.speed = speed
      } else {
        st.speed = 0
      }
      st.pos.y = terrainHeight(st.pos.x, st.pos.z)

      runtime.playerPos.copy(st.pos)
      runtime.playerHeading = st.heading
      runtime.speed = st.speed
      runtime.heading = st.heading
      runtime.followPos.set(st.pos.x, st.pos.y + 1.5, st.pos.z)
    } else {
      // While driving, keep the (hidden) player at the vehicle so exiting and
      // the nearest-vehicle checks always use the real position.
      const v = runtime.vehiclePos[mode]
      st.pos.x = v.x
      st.pos.z = v.z
      st.pos.y = terrainHeight(v.x, v.z)
      runtime.playerPos.copy(st.pos)
    }

    // --- avatar + physics body --------------------------------------------
    const av = avatarRef.current
    if (av) {
      av.visible = mode === 'walk'
      if (av.visible) {
        av.position.set(st.pos.x, st.pos.y, st.pos.z)
        av.rotation.y = st.heading
      }
    }
    const body = rigidRef.current
    if (body) {
      body.setNextKinematicTranslation({
        x: st.pos.x,
        y: st.pos.y + 0.95,
        z: st.pos.z,
      })
    }

    // --- nearest vehicle (for the HUD prompt) ------------------------------
    if (mode === 'walk') {
      runtime.nearestVehicle = nearestVehicle()
    } else {
      runtime.nearestVehicle = null
    }
  })

  return (
    <>
      <RigidBody
        ref={rigidRef}
        type="kinematicPosition"
        colliders={false}
        position={[START.x, 2, START.z]}
      >
        <CapsuleCollider args={[0.5, 0.35]} friction={0.6} />
      </RigidBody>

      {/* The walking avatar: a simple, readable figure with a soft shadow. */}
      <group ref={avatarRef} visible={false}>
        <mesh castShadow position={[0, 1.05, 0]}>
          <capsuleGeometry args={[0.28, 0.7, 6, 12]} />
          <meshStandardMaterial color="#3c6e8f" roughness={0.7} />
        </mesh>
        <mesh castShadow position={[0, 1.72, 0]}>
          <sphereGeometry args={[0.22, 16, 12]} />
          <meshStandardMaterial color="#d9c6a4" roughness={0.72} />
        </mesh>
        <mesh castShadow position={[0, 1.86, -0.02]}>
          <sphereGeometry args={[0.23, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#1d2228" roughness={0.8} />
        </mesh>
      </group>

      <VehicleRig kind="bike" control={control} active={mode === 'bike'} />
      <VehicleRig kind="car" control={control} active={mode === 'car'} />
    </>
  )
}
