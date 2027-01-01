// Buildings.jsx — simple low-poly box buildings in clusters.
//
// Buildings are grouped into clusters (a few per district) and drawn
// with a single InstancedMesh for performance: one draw call for all
// ~180 buildings instead of one mesh each. A seeded random generator
// keeps the city layout the same on every load.

import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'

// Small deterministic RNG so the layout is stable between reloads.
function mulberry32(seed) {
  return function () {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Warm city palette (whites, beiges, light oranges, greys).
const PALETTE = ['#f5e6c8', '#e8d5b5', '#d9c8a9', '#f0f0e8', '#e6d0b3', '#cfd8dc', '#ffe0b2', '#fff3e0']

// Cluster centres: [x, z]. North clusters (Athwa) use negative Z,
// south clusters (Adajan) use positive Z. All stay clear of the river.
const CLUSTERS = [
  // Athwa (north)
  [-50, -45],
  [-15, -60],
  [20, -40],
  [55, -55],
  [0, -30],
  // Adajan (south)
  [-45, 45],
  [-10, 60],
  [25, 40],
  [60, 55],
  [5, 30],
]

const BUILDINGS_PER_CLUSTER = 18

function generateBuildings() {
  const rand = mulberry32(42)
  const buildings = []

  for (const [cx, cz] of CLUSTERS) {
    for (let i = 0; i < BUILDINGS_PER_CLUSTER; i++) {
      // Scatter inside a ~24x24 area around the cluster centre.
      const x = cx + (rand() - 0.5) * 24
      const z = cz + (rand() - 0.5) * 24
      buildings.push({
        x,
        z,
        w: 3 + rand() * 3, // width  3-6
        d: 3 + rand() * 3, // depth  3-6
        h: 3 + rand() * 11, // height 3-14
        rot: (rand() > 0.5 ? Math.PI / 2 : 0) + (rand() - 0.5) * 0.2,
        color: PALETTE[Math.floor(rand() * PALETTE.length)],
      })
    }
  }
  return buildings
}

export default function Buildings() {
  const buildings = useMemo(generateBuildings, [])
  const meshRef = useRef()

  // Write each building's transform + colour into the instanced mesh.
  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()

    buildings.forEach((b, i) => {
      dummy.position.set(b.x, b.h / 2, b.z) // sit on the ground
      dummy.rotation.set(0, b.rot, 0)
      dummy.scale.set(b.w, b.h, b.d)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, color.set(b.color))
    })

    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [buildings])

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, buildings.length]}
      castShadow
      receiveShadow
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.8} />
    </instancedMesh>
  )
}
