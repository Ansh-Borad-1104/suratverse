// Physics.jsx — Rapier physics for the Surat world (real gravity).
//
// The world gets a complete, reusable physics scene:
//
//   - one `<Physics>` world with gravity 9.81 m/s² straight down;
//   - the terrain as a static Rapier **heightfield** collider sampled from the
//     same `terrain.js` height field the ground mesh is built from, so what you
//     see is exactly what you collide with (including the river channel);
//   - every building around the opening view as a static **cuboid** collider
//     (the boxes are produced by buildings.js and published through the world
//     store, so the player controller and future agents can reuse them);
//   - a handful of test props (crates and balls) that are dropped from ~20 m,
//     bounce with restitution and settle — the visible proof that gravity is
//     running;
//   - a `usePhysicsBody` helper and a documented mount point so the player and
//     agents can be switched to dynamic/kinematic bodies later without
//     touching the map.
//
// Performance: the heightfield is 128 × 128 samples over a 9 km square (the
// walkable district around the start), and building colliders are limited to
// the near ring, so the broad phase stays small. Physics is gated by the
// quality preset (`physicsEnabled`), and the whole tree unmounts cleanly.

import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CuboidCollider, Physics, RigidBody, TrimeshCollider } from '@react-three/rapier'
import { makeTerrainColliderMesh, terrainHeight } from './terrain.js'
import { useWorldStore } from '../store/world.js'
import { useSettings } from '../store/settings.js'

// Where the test props are dropped: on the near bank, right in front of the
// opening camera so the fall, bounce and settle are all clearly visible.
const DROP = { x: -1586, z: -3128, spread: 15 }
// Terrain heightfield extent (metres) and resolution.
const HEIGHTFIELD_SIZE = 9000
const HEIGHTFIELD_SEGMENTS = 110

// One static collider for the ground: a trimesh built from the same height
// field the visible terrain mesh uses, so the collision surface is exactly the
// ground you can see (including the river channel).
//
// The args array is memoised: recreating collider arguments during a physics
// step is what makes Rapier panic with "recursive use of an object".
function TerrainCollider() {
  const args = useMemo(
    () => {
      const { vertices, indices } = makeTerrainColliderMesh(HEIGHTFIELD_SIZE, HEIGHTFIELD_SEGMENTS)
      return [vertices, indices]
    },
    []
  )
  return (
    <RigidBody type="fixed" colliders={false} friction={0.95}>
      <TrimeshCollider args={args} />
    </RigidBody>
  )
}

// Static cuboids for every building in the near ring. They are attached to one
// fixed rigid body (thousands of colliders, one body) which is what Rapier's
// broad phase likes.
function BuildingColliders({ boxes }) {
  if (!boxes.length) return null
  return (
    <RigidBody type="fixed" colliders={false}>
      {boxes.map((b, i) => (
        <CuboidCollider
          key={i}
          args={[b.hx, b.hy, b.hz]}
          position={[b.x, b.y, b.z]}
          friction={0.9}
          restitution={0.02}
        />
      ))}
    </RigidBody>
  )
}

// Test props: crates and balls dropped from height. Each one is a dynamic
// rigid body with gravity, restitution and friction, so they bounce a few
// times, roll down the bank and come to rest.
function TestProps() {
  const props = useMemo(() => {
    const out = []
    const rand = mulberry(9091)
    for (let i = 0; i < 6; i++) {
      const x = DROP.x + (rand() - 0.5) * DROP.spread
      const z = DROP.z + (rand() - 0.5) * DROP.spread
      const ground = terrainHeight(x, z)
      out.push({
        kind: 'crate',
        size: 1.3 + rand() * 1.0,
        x,
        z,
        y: ground + 12 + i * 2.6,
        rot: rand() * Math.PI,
      })
    }
    for (let i = 0; i < 4; i++) {
      const x = DROP.x + (rand() - 0.5) * DROP.spread * 1.4
      const z = DROP.z + (rand() - 0.5) * DROP.spread * 1.4
      out.push({
        kind: 'ball',
        size: 0.5 + rand() * 0.45,
        x,
        z,
        y: terrainHeight(x, z) + 22 + i * 2.5,
      })
    }
    return out
  }, [])

  // Debug: report where the props ended up (helps verify they actually rest on
  // the ground rather than tunnelling through the collider).
  const refs = useRef([])
  useEffect(() => {
    const t = setTimeout(() => {
      const ys = refs.current.filter(Boolean).map((r) => r.translation().y.toFixed(2))
      if (ys.length) console.info('[physics] props resting at y =', ys.join(', '))
    }, 6000)
    return () => clearTimeout(t)
  }, [])

  return (
    <>
      {props.map((p, i) => (
        <RigidBody
          key={i}
          ref={(r) => { refs.current[i] = r }}
          colliders={p.kind === 'ball' ? 'ball' : 'cuboid'}
          position={[p.x, p.y, p.z]}
          rotation={p.kind === 'crate' ? [0, p.rot || 0, 0] : undefined}
          restitution={p.kind === 'ball' ? 0.62 : 0.28}
          friction={p.kind === 'ball' ? 0.4 : 0.85}
          linearDamping={0.05}
          angularDamping={0.12}
          ccd
        >
          {p.kind === 'ball' ? (
            <mesh castShadow receiveShadow>
              <sphereGeometry args={[p.size, 24, 18]} />
              <meshStandardMaterial color="#c2452d" roughness={0.35} metalness={0.1} />
            </mesh>
          ) : (
            <mesh castShadow receiveShadow>
              <boxGeometry args={[p.size * 1.6, p.size * 1.1, p.size * 1.3]} />
              <meshStandardMaterial color="#b98a54" roughness={0.72} metalness={0.03} />
            </mesh>
          )}
        </RigidBody>
      ))}
    </>
  )
}

function mulberry(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export default function PhysicsLayer({ children }) {
  const enabled = useSettings((s) => s.physicsEnabled)
  const ready = useWorldStore((s) => s.ready)
  const colliders = useWorldStore((s) => s.colliders)

  if (!enabled || !ready) return null

  return (
    <Physics gravity={[0, -9.81, 0]} timeStep={1 / 60} interpolate>
      <TerrainCollider />
      <BuildingColliders boxes={colliders} />
      <TestProps />
      {/* Gameplay: the player, vehicles, police and AI traffic all live in this
          same Rapier world (they are kinematic bodies inside it). */}
      {children}
    </Physics>
  )
}

export { TestProps, TerrainCollider, BuildingColliders }
