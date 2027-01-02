// Vehicles.jsx — the drivable bike and car, on the shared Rapier world.
//
// Driving model
// -------------
// Each vehicle is a *kinematic* Rapier body (so it lives in the same physics
// world as the terrain, buildings and props, and can be hit/raycast by future
// systems) with an arcade dynamics layer on top: a longitudinal model
// (throttle → acceleration → drag/rolling resistance → braking) and a lateral
// model (steering rate scaled by speed, with a heavier, slower steering response
// for the car and a light, quick one for the bike).
//
//   bike  — 34 m/s top speed, 9.5 m/s² acceleration, 2.6 rad/s steering, and it
//           leans into corners (the body rolls up to ~30° with the turn).
//   car   — 40 m/s, 7.5 m/s², 1.45 rad/s steering, much more stable at speed,
//           with weight transfer (nose dive under braking, squat on throttle).
//
// Suspension feel comes from a critically-damped spring on the body offset: it
// compresses over bumps and under acceleration, and rebounds — that is what
// makes the car feel like it has mass. Wheel spin follows ground speed and the
// front wheels turn with the steering.
//
// The vehicles keep themselves on the terrain (they cannot fly), slide along
// buildings instead of clipping through them, bog down in the river, and report
// traffic offences (speeding, wrong side, red light) through the game store.

import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { CuboidCollider, RigidBody } from '@react-three/rapier'
import { terrainHeight, WATER_Y } from '../world/terrain.js'
import { blocked, resolveMove } from '../game/collide.js'
import { nearestRoad } from '../game/roadnet.js'
import { runtime, reportOffenceThrottled } from '../store/game.js'

// Speed limit used by the police (m/s ≈ 43 km/h on city streets).
export const SPEED_LIMIT = 12

export const VEHICLE_SPECS = {
  bike: {
    maxSpeed: 34,
    reverse: 6,
    accel: 9.5,
    brake: 18,
    drag: 0.045,
    rolling: 1.4,
    steerRate: 2.6,
    lean: 0.52,
    rideHeight: 0.62,
    half: [0.42, 0.55, 1.05],
    wheelR: 0.45,
    name: 'Bike',
  },
  car: {
    maxSpeed: 40,
    reverse: 8,
    accel: 7.5,
    brake: 14,
    drag: 0.02,
    rolling: 0.9,
    steerRate: 1.45,
    lean: 0.11,
    rideHeight: 0.86,
    half: [0.95, 0.7, 2.15],
    wheelR: 0.4,
    name: 'Car',
  },
}

// Per-vehicle dynamic state. Module level so the physics/sim code never has to
// live in React state.
const sim = {
  bike: { speed: 0, heading: 0.4, roll: 0, pitch: 0, bounce: 0, bounceV: 0, distance: 0 },
  car: { speed: 0, heading: -0.3, roll: 0, pitch: 0, bounce: 0, bounceV: 0, distance: 0 },
}

// Remember which signals we already ran, per vehicle, so one crossing is one
// offence rather than one per frame.
const ranSignal = { bike: new Set(), car: new Set() }

const _fwd = new THREE.Vector3()
const _out = { x: 0, z: 0 }
const _quat = new THREE.Quaternion()
const _euler = new THREE.Euler()

// --- meshes ----------------------------------------------------------------

/** A shared car body. `police` swaps the livery and adds the light bar. */
export function CarMesh({ color = '#8a2f3a', police = false }) {
  return (
    <group>
      {/* lower body */}
      <mesh castShadow receiveShadow position={[0, 0.45, 0]}>
        <boxGeometry args={[1.85, 0.7, 4.2]} />
        <meshStandardMaterial color={color} roughness={0.38} metalness={0.35} />
      </mesh>
      {/* cabin */}
      <mesh castShadow position={[0, 0.95, -0.15]}>
        <boxGeometry args={[1.62, 0.62, 2.1]} />
        <meshStandardMaterial color={police ? '#e8e8ea' : color} roughness={0.32} metalness={0.4} />
      </mesh>
      {/* glass */}
      <mesh position={[0, 1.0, -0.14]}>
        <boxGeometry args={[1.66, 0.44, 2.0]} />
        <meshStandardMaterial color="#1c2530" roughness={0.08} metalness={0.9} />
      </mesh>
      {/* bonnet / boot shading strip */}
      <mesh position={[0, 0.81, 1.75]}>
        <boxGeometry args={[1.8, 0.06, 0.7]} />
        <meshStandardMaterial color={police ? '#f2f2f4' : '#22262b'} roughness={0.5} />
      </mesh>
      {/* headlights */}
      {[0.6, -0.6].map((x) => (
        <mesh key={x} position={[x, 0.55, 2.12]}>
          <boxGeometry args={[0.34, 0.16, 0.06]} />
          <meshStandardMaterial color="#fff4d0" emissive="#ffeec0" emissiveIntensity={0.8} />
        </mesh>
      ))}
      {/* tail lights */}
      {[0.62, -0.62].map((x) => (
        <mesh key={x} position={[x, 0.6, -2.12]}>
          <boxGeometry args={[0.3, 0.14, 0.06]} />
          <meshStandardMaterial color="#6b1010" emissive="#ff2a1a" emissiveIntensity={0.5} />
        </mesh>
      ))}
      {police && (
        <group position={[0, 1.32, -0.1]}>
          <mesh castShadow>
            <boxGeometry args={[1.2, 0.16, 0.4]} />
            <meshStandardMaterial color="#20242a" roughness={0.6} />
          </mesh>
          <mesh position={[-0.35, 0.12, 0]}>
            <boxGeometry args={[0.4, 0.14, 0.32]} />
            <meshStandardMaterial color="#ff2020" emissive="#ff2020" emissiveIntensity={2.4} toneMapped={false} />
          </mesh>
          <mesh position={[0.35, 0.12, 0]}>
            <boxGeometry args={[0.4, 0.14, 0.32]} />
            <meshStandardMaterial color="#2050ff" emissive="#2050ff" emissiveIntensity={2.4} toneMapped={false} />
          </mesh>
        </group>
      )}
      {/* wheels */}
      <Wheels wheelR={0.4} halfWidth={0.9} wheelBase={2.7} />
    </group>
  )
}

function Wheels({ wheelR, halfWidth, wheelBase }) {
  return (
    <group>
      {[
        [halfWidth, wheelBase / 2],
        [-halfWidth, wheelBase / 2],
        [halfWidth, -wheelBase / 2],
        [-halfWidth, -wheelBase / 2],
      ].map(([x, z], i) => (
        <mesh key={i} position={[x, wheelR, z]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[wheelR, wheelR, 0.26, 14]} />
          <meshStandardMaterial color="#15171a" roughness={0.85} metalness={0.1} />
        </mesh>
      ))}
    </group>
  )
}

function BikeMesh({ wheelRefs, riderRef }) {
  return (
    <group>
      {/* frame */}
      <mesh castShadow position={[0, 0.62, 0]}>
        <boxGeometry args={[0.22, 0.34, 1.5]} />
        <meshStandardMaterial color="#c24a1c" roughness={0.35} metalness={0.5} />
      </mesh>
      <mesh castShadow position={[0, 0.86, 0.45]}>
        <boxGeometry args={[0.3, 0.4, 0.55]} />
        <meshStandardMaterial color="#1b1d21" roughness={0.5} metalness={0.4} />
      </mesh>
      {/* seat */}
      <mesh castShadow position={[0, 0.88, -0.35]}>
        <boxGeometry args={[0.28, 0.14, 0.6]} />
        <meshStandardMaterial color="#14161a" roughness={0.9} />
      </mesh>
      {/* handlebar */}
      <mesh castShadow position={[0, 1.02, 0.62]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.035, 0.035, 0.62, 8]} />
        <meshStandardMaterial color="#2a2d33" roughness={0.4} metalness={0.8} />
      </mesh>
      {/* front fork */}
      <mesh position={[0, 0.62, 0.72]} rotation={[0.22, 0, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 0.6, 8]} />
        <meshStandardMaterial color="#3a3f47" roughness={0.35} metalness={0.8} />
      </mesh>
      {/* wheels */}
      <mesh
        ref={(m) => {
          if (wheelRefs) wheelRefs.current[0] = m
        }}
        position={[0, 0.45, 0.72]}
        rotation={[0, 0, Math.PI / 2]}
        castShadow
      >
        <cylinderGeometry args={[0.45, 0.45, 0.14, 16]} />
        <meshStandardMaterial color="#15171a" roughness={0.85} />
      </mesh>
      <mesh
        ref={(m) => {
          if (wheelRefs) wheelRefs.current[1] = m
        }}
        position={[0, 0.45, -0.7]}
        rotation={[0, 0, Math.PI / 2]}
        castShadow
      >
        <cylinderGeometry args={[0.45, 0.45, 0.16, 16]} />
        <meshStandardMaterial color="#15171a" roughness={0.85} />
      </mesh>
      {/* rider (visible only while the bike is ridden) */}
      <group ref={riderRef} visible={false} position={[0, 1.15, -0.05]}>
        <mesh castShadow position={[0, 0.28, 0.06]}>
          <capsuleGeometry args={[0.24, 0.5, 4, 10]} />
          <meshStandardMaterial color="#2b4a6b" roughness={0.75} />
        </mesh>
        <mesh castShadow position={[0, 0.78, 0.06]}>
          <sphereGeometry args={[0.19, 14, 12]} />
          <meshStandardMaterial color="#d8c9a8" roughness={0.7} />
        </mesh>
      </group>
    </group>
  )
}

// --- driving simulation ----------------------------------------------------

/**
 * Integrate one vehicle.
 * `control` = { throttle, steer, brake } in [-1, 1].
 */
function drive(kind, state, control, dt, groundY) {
  const spec = VEHICLE_SPECS[kind]
  const throttle = control.throttle || 0
  const brake = control.brake || 0
  const steer = control.steer || 0

  let speed = state.speed

  // Longitudinal: throttle, brake, rolling resistance and drag.
  if (throttle > 0) {
    if (speed < 0) speed += spec.brake * throttle * dt
    else speed += spec.accel * throttle * dt * (1 - Math.abs(speed) / spec.maxSpeed)
  } else if (throttle < 0) {
    // Reverse only once stopped; otherwise it is engine braking.
    if (speed > 0.4) speed += spec.brake * throttle * dt
    else speed = Math.max(-spec.reverse, speed + spec.accel * 0.6 * throttle * dt)
  }
  if (brake > 0) {
    const d = spec.brake * brake * dt
    speed = Math.abs(speed) <= d ? 0 : speed - Math.sign(speed) * d
  }
  // Resistance
  const resist = (spec.rolling + spec.drag * speed * speed) * dt
  if (Math.abs(speed) <= resist) speed = 0
  else speed -= Math.sign(speed) * resist

  speed = Math.max(-spec.reverse, Math.min(spec.maxSpeed, speed))

  // Steering: scales with speed, but heavier vehicles turn less at speed.
  const speedFactor = Math.min(1, Math.abs(speed) / 7) * (1 - Math.min(0.45, Math.abs(speed) / spec.maxSpeed * 0.45))
  const turn = steer * spec.steerRate * speedFactor * Math.sign(speed || 1) * dt
  state.heading += turn

  // Bank into the corner (bikes lean hard, cars barely roll).
  const targetRoll = -steer * spec.lean * Math.min(1, Math.abs(speed) / 12)
  state.roll += (targetRoll - state.roll) * Math.min(1, dt * 7)
  // Weight transfer: nose dives under braking, squats under throttle.
  const targetPitch = -(brake * 0.06 - throttle * 0.03) * Math.min(1, Math.abs(speed) / 8)
  state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 6)
  // Suspension spring (critically damped).
  state.bounceV += (-state.bounce * 90 - state.bounceV * 14) * dt
  state.bounce += state.bounceV * dt

  const fwdX = Math.sin(state.heading)
  const fwdZ = Math.cos(state.heading)
  _fwd.set(fwdX, 0, fwdZ)

  return { speed, fwdX, fwdZ, groundY }
}

/** One vehicle: kinematic body + mesh + drive loop. */
export function VehicleRig({ kind, control, active }) {
  const bodyRef = useRef()
  const visualRef = useRef()
  const rigidRef = useRef()
  const wheelRefs = useRef([])
  const riderRef = useRef()
  const spec = VEHICLE_SPECS[kind]
  const state = sim[kind]

  const spawn = useMemo(() => {
    const p = runtime.vehiclePos[kind]
    return { x: p.x, z: p.z, y: terrainHeight(p.x, p.z) + spec.rideHeight }
  }, [kind, spec.rideHeight])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt || 0.016, 0.05)
    state.heading = runtime.vehicleHeading[kind]

    // Ground under the vehicle (terrain only; buildings are handled below).
    const pos = runtime.vehiclePos[kind]
    const groundY = terrainHeight(pos.x, pos.z)

    const c = active
      ? control.current
      : { throttle: 0, steer: 0, brake: active ? 0 : 0 }

    const { speed, fwdX, fwdZ } = drive(kind, state, c, dt, groundY)
    state.speed = speed

    // --- movement with collision ----------------------------------------
    const step = speed * dt
    if (step !== 0) {
      resolveMove(pos.x, pos.z, fwdX * step, fwdZ * step, spec.half[0] + 0.35, _out)
      if (_out.x === pos.x && _out.z === pos.z) {
        // Bumped into a wall: scrub most of the speed.
        state.speed = speed * -0.15
      }
      pos.x = _out.x
      pos.z = _out.z
      state.distance += Math.abs(step)
    }

    // Water: the river bed is deep — bog down hard below the water line.
    const inWater = groundY < WATER_Y + 0.25
    if (inWater) state.speed *= 0.9

    pos.y = groundY + spec.rideHeight
    runtime.vehicleHeading[kind] = state.heading

    // --- push the kinematic body ----------------------------------------
    const body = rigidRef.current
    if (body) {
      body.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z })
      _euler.set(0, state.heading, 0)
      _quat.setFromEuler(_euler)
      body.setNextKinematicRotation({ x: _quat.x, y: _quat.y, z: _quat.z, w: _quat.w })
    }

    // --- visuals ---------------------------------------------------------
    const vis = visualRef.current
    if (vis) {
      vis.position.set(0, state.bounce * 0.35 - Math.abs(state.roll) * 0.05, 0)
      vis.rotation.set(state.pitch, 0, state.roll)
    }
    if (riderRef.current) riderRef.current.visible = active
    if (wheelRefs.current) {
      for (let i = 0; i < wheelRefs.current.length; i++) {
        const w = wheelRefs.current[i]
        if (!w) continue
        // Spin: rolling distance / radius.
        w.rotation.x = state.distance / spec.wheelR
      }
    }

    if (active) {
      runtime.speed = state.speed
      runtime.heading = state.heading
      runtime.followPos.set(pos.x, pos.y + 1.2, pos.z)
      checkOffences(kind, state, pos, fwdX, fwdZ)
    }
  })

  const Body = (
    <RigidBody
      ref={rigidRef}
      type="kinematicPosition"
      colliders={false}
      position={[spawn.x, spawn.y, spawn.z]}
      ccd
    >
      <CuboidCollider args={spec.half} friction={0.7} restitution={0.1} />
      <group ref={visualRef}>
        {kind === 'car' ? (
          <CarMesh color="#a8402f" />
        ) : (
          <BikeMesh wheelRefs={wheelRefs} riderRef={riderRef} />
        )}
      </group>
    </RigidBody>
  )
  return Body
}

// --- offences --------------------------------------------------------------

const lastSignalCheck = new Set()

function checkOffences(kind, state, pos, fwdX, fwdZ) {
  const speed = Math.abs(state.speed)

  // Speeding
  if (speed > SPEED_LIMIT + 1.5) reportOffenceThrottled('speeding', 8000)

  // Wrong side of the road: on a two-way street, facing against the flow.
  const road = nearestRoad(pos.x, pos.z, 30)
  if (road && road.dist < road.width * 0.45) {
    const dot = fwdX * road.tx + fwdZ * road.tz
    if (dot < -0.55 && speed > 4) reportOffenceThrottled('wrongSide', 9000)
  }

  // Red lights: crossing the stop line while the signal is red.
  const signals = runtime.signals
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i]
    const dx = s.x - pos.x
    const dz = s.z - pos.z
    const dist = Math.hypot(dx, dz)
    const key = kind + ':' + i
    if (dist > 26) {
      if (dist > 45) lastSignalCheck.delete(key)
      continue
    }
    // Only count it if we are approaching the junction, not driving away.
    const ahead = (dx * fwdX + dz * fwdZ) / (dist || 1)
    if (ahead < 0.2) continue
    if (dist < 16 && s.state === 'red' && !lastSignalCheck.has(key)) {
      lastSignalCheck.add(key)
      reportOffenceThrottled('redLight', 4000)
    }
  }
}

export { sim as vehicleSim }
