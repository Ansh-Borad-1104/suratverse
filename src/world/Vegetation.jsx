// Vegetation.jsx — realistic vegetation for the Surat world.
//
//   - Trees: instanced meshes placed along roads and in parks (Sarthana Nature
//     Park, Dutch Garden). Each tree = bark trunk + leafy foliage (two material
//     groups). Wind sway is applied per-instance in useFrame. Two LOD levels
//     (detailed cone foliage near the camera, simple icosahedron far away) are
//     selected by camera distance every frame.
//   - Grass: instanced flat grass tufts on open ground and in parks, with
//     density controlled by the quality preset.
//
// Everything uses instancing (never thousands of separate meshes). Density is
// driven by the `treeCount` / `grassCount` fields of the settings store.

import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useSettings } from '../store/settings.js'
import { useMaterials } from './materials.js'
import InstancedMeshFromMatrices from './InstancedMesh.jsx'
import { resolveLanduse, mulberry32 } from './landuse.js'

// Return a non-indexed geometry (converted only if it has an index), so
// mergeGeometries always sees compatible attributes across trunk + foliage.
function nonIndexed(geo) {
  return geo.index ? geo.toNonIndexed() : geo
}

// Build a tree geometry with two material groups: [trunk(bark), foliage(leaf)].
// `detailed` picks a cone foliage; otherwise a low-poly icosahedron (LOD).
// Both parts are non-indexed so they have compatible attributes for
// mergeGeometries (CylinderGeometry is indexed, IcosahedronGeometry is not).
function makeTreeGeometry(detailed) {
  const trunk = nonIndexed(new THREE.CylinderGeometry(0.35, 0.55, 4, 6))
  trunk.translate(0, 2, 0)
  const foliage = nonIndexed(
    detailed ? new THREE.ConeGeometry(2.6, 5.5, 7) : new THREE.IcosahedronGeometry(2.4, 0)
  )
  foliage.translate(0, 6, 0)
  trunk.clearGroups()
  foliage.clearGroups()
  trunk.addGroup(0, trunk.count, 0)
  foliage.addGroup(0, foliage.count, 1)
  return mergeGeometries([trunk, foliage], true)
}

// Generate candidate tree positions. The river-bank belt and the park clusters
// come first so a few of them are always rendered (see GREEN_BELT below); the
// road-side trees fill the rest of the budget.
// Ray-casting point-in-polygon test, used to keep trees out of the river.
function insideRing(ring, x, z) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside
    }
  }
  return inside
}

function makeTreePositions(data, landuse) {
  const { roads, water = {} } = data.layers
  const belt = []
  const roadside = []
  const rings = water.polygons || []
  const onWater = (x, z) => rings.some((ring) => ring.length > 3 && insideRing(ring, x, z))
  const pushBelt = (x, z) => {
    if (!onWater(x, z)) belt.push([x, z])
  }

  // Along both river banks (polygon rings and the centerline strips), offset
  // away from the water so the Tapi reads as a green corridor.
  const pushBank = (x, z, cx, cz) => {
    const dx = x - cx
    const dz = z - cz
    const len = Math.hypot(dx, dz) || 1
    pushBelt(x + (dx / len) * 18, z + (dz / len) * 18)
  }
  for (const ring of water.polygons || []) {
    if (!ring || ring.length < 8) continue
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) { cx += x; cz += z }
    cx /= ring.length
    cz /= ring.length
    for (let i = 0; i < ring.length; i += 3) pushBank(ring[i][0], ring[i][1], cx, cz)
  }
  for (const line of water.lines || []) {
    if (!line || line.length < 3) continue
    // Only real rivers get a planted bank: short drains and canals are mapped
    // through the middle of built-up blocks, where trees would grow in the
    // road. Rivers are the long centrelines (the Tapi is >15 km in one way).
    let length = 0
    for (let i = 1; i < line.length; i++) {
      length += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
    }
    if (length < 4000) continue
    for (let i = 0; i < line.length; i += 1) {
      const [x, z] = line[i]
      const prev = line[Math.max(0, i - 1)]
      const next = line[Math.min(line.length - 1, i + 1)]
      const dx = next[0] - prev[0]
      const dz = next[1] - prev[1]
      const len = Math.hypot(dx, dz) || 1
      // Perpendicular offsets on both banks: a row at the water's edge and a
      // second row further back, so the Tapi reads as a green corridor.
      for (const off of [108, 124, 140, 156, 172]) {
        pushBelt(x - (dz / len) * off, z + (dx / len) * off)
        pushBelt(x + (dz / len) * off, z - (dx / len) * off)
      }
    }
  }

  // Parks and open fields from the landuse layer (OSM where available,
  // derived approximations otherwise): scattered clusters of trees.
  const rand = mulberry32(4241)
  for (const park of landuse.parks) {
    const ring = park.points
    let cx = 0
    let cz = 0
    let maxR = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length
    for (const [x, z] of ring) maxR = Math.max(maxR, Math.hypot(x - cx, z - cz))
    const count = Math.min(90, Math.max(14, Math.round(maxR / 4)))
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * maxR * 0.85
      pushBelt(cx + Math.cos(a) * r, cz + Math.sin(a) * r)
    }
  }
  for (const field of landuse.fields) {
    const ring = field.points
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length
    // A few scattered trees / hedgerow clumps per field.
    for (let i = 0; i < 4; i++) {
      pushBelt(cx + (rand() - 0.5) * 180, cz + (rand() - 0.5) * 180)
    }
  }

  // Along roads: step along each polyline, offset perpendicular to both sides.
  // Major roads get a street-tree every ~18 m, lanes every ~40 m.
  const MAJOR = /motorway|trunk|primary|secondary/
  for (const road of roads) {
    const pts = road.points
    if (pts.length < 2) continue
    const step = MAJOR.test(road.class || '') ? 18 : 40
    let prev = pts[0]
    for (let i = 1; i < pts.length; i++) {
      const cur = pts[i]
      const dx = cur[0] - prev[0]
      const dz = cur[1] - prev[1]
      const len = Math.hypot(dx, dz)
      if (len > 18 && (len > step || MAJOR.test(road.class || ''))) {
        const nx = -dz / (len || 1)
        const nz = dx / (len || 1)
        const mx = (prev[0] + cur[0]) / 2
        const mz = (prev[1] + cur[1]) / 2
        const off = 7
        roadside.push([mx + nx * off, mz + nz * off])
        roadside.push([mx - nx * off, mz - nz * off])
      }
      prev = cur
    }
  }

  return { belt, roadside }
}

// Generate candidate grass positions: along roads and in parks.
function makeGrassPositions(data) {
  const positions = []
  const { roads, landmarks } = data.layers

  for (const road of roads) {
    const pts = road.points
    if (pts.length < 2) continue
    let prev = pts[0]
    for (let i = 1; i < pts.length; i++) {
      const cur = pts[i]
      const dx = cur[0] - prev[0]
      const dz = cur[1] - prev[1]
      const len = Math.hypot(dx, dz)
      if (len > 12) {
        const nx = -dz / (len || 1)
        const nz = dx / (len || 1)
        const mx = (prev[0] + cur[0]) / 2
        const mz = (prev[1] + cur[1]) / 2
        positions.push([mx + nx * 2, mz + nz * 2])
        positions.push([mx - nx * 2, mz - nz * 2])
      }
      prev = cur
    }
  }

  // Park grass clusters.
  const parks = landmarks.filter((l) => /sarthana|dutch garden/i.test(l.name))
  for (const park of parks) {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2
      const r = Math.random() * 50
      positions.push([park.x + Math.cos(a) * r, park.z + Math.sin(a) * r])
    }
  }

  return positions
}

// One instanced tree mesh that does per-frame LOD selection + wind sway.
function TreeLayer({ positions, materials, detailed }) {
  const meshRef = useRef()
  const geo = useMemo(() => makeTreeGeometry(detailed), [detailed])

  // Precompute per-tree transform base (position + scale + wind phase).
  const trees = useMemo(
    () =>
      positions.map((p, i) => ({
        pos: new THREE.Vector3(p[0], 0, p[1]),
        scale: 1.1 + (i % 5) * 0.18,
        phase: i * 0.7,
        speed: 0.6 + (i % 4) * 0.2,
      })),
    [positions]
  )

  const dummy = useMemo(() => new THREE.Object3D(), [])

  useFrame(({ camera }) => {
    const mesh = meshRef.current
    if (!mesh || trees.length === 0) return
    const camPos = camera.position
    // Detailed foliage close to the camera, cheap foliage beyond it. The two
    // layers must meet exactly, otherwise trees in the gap disappear.
    const threshold = 1100
    let idx = 0
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i]
      const dist = camPos.distanceTo(t.pos)
      const active = detailed ? dist < threshold : dist >= threshold
      if (!active) continue
      const sway = Math.sin(performance.now() * 0.001 * t.speed + t.phase) * 0.05
      dummy.position.copy(t.pos)
      dummy.rotation.set(0, 0, sway)
      dummy.scale.setScalar(t.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(idx, dummy.matrix)
      idx++
    }
    // Shrink the count to the number of active instances this frame.
    if (mesh.count !== idx) mesh.count = idx
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[geo, [materials.bark, materials.leaf], positions.length]}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
}

// Number of guaranteed river-bank / park trees.
const GREEN_BELT = 2600

// Pick `count` entries spread across the whole candidate list.
function sampleEvenly(list, count) {
  if (!count || list.length <= count) return list
  const out = []
  const stride = list.length / count
  for (let i = 0; i < count; i++) out.push(list[Math.floor(i * stride)])
  return out
}

export default function Vegetation() {
  const [data, setData] = useState(null)
  const { ready, mats } = useMaterials()
  const treeCount = useSettings((s) => s.treeCount)
  const grassCount = useSettings((s) => s.grassCount)

  useEffect(() => {
    fetch('/data/surat.json')
      .then((res) => res.json())
      .then(setData)
      .catch((err) => console.error('Failed to load surat.json', err))
  }, [])

  const landuse = useMemo(
    () => (data ? resolveLanduse(data) : { parks: [], fields: [] }),
    [data]
  )
  const treePools = useMemo(
    () => (data ? makeTreePositions(data, landuse) : { belt: [], roadside: [] }),
    [data, landuse]
  )
  const grassPositions = useMemo(
    () => (data ? makeGrassPositions(data) : []),
    [data]
  )

  // Pick the preset density out of the candidate pools by even stride, not by
  // taking the head of the list: the pool is ordered by road, so slice() only
  // ever produced trees in one corner of the city (and dropped the river-bank
  // belt entirely, which is appended last).
  const trees = useMemo(() => {
    // The river-bank / park belt is always drawn (up to GREEN_BELT entries) so
    // greenery is visible from the water even at the low preset.
    const belt = sampleEvenly(treePools.belt, Math.min(GREEN_BELT, treeCount))
    const rest = sampleEvenly(treePools.roadside, Math.max(treeCount - belt.length, 0))
    return belt.concat(rest)
  }, [treePools, treeCount])
  const grass = useMemo(
    () => sampleEvenly(grassPositions, grassCount),
    [grassPositions, grassCount]
  )

  // Grass geometry: a small flat tuft plane (rotated flat).
  const grassGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1.4, 1.4)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])

  // Set grass instance transforms once.
  const grassMatrices = useMemo(() => {
    const out = []
    const dummy = new THREE.Object3D()
    for (const p of grass) {
      dummy.position.set(p[0], 0.1, p[1])
      dummy.rotation.set(0, Math.random() * Math.PI, 0)
      dummy.scale.setScalar(0.9 + Math.random() * 0.4)
      dummy.updateMatrix()
      out.push(dummy.matrix.clone())
    }
    return out
  }, [grass])

  if (!data || !ready || !mats || trees.length === 0) return null

  return (
    <group>
      {/* Trees: detailed layer (near camera) + simple LOD layer (far). */}
      <TreeLayer positions={trees} materials={mats} detailed />
      <TreeLayer positions={trees} materials={mats} detailed={false} />

      {/* Grass: instanced flat tufts. */}
      <InstancedMeshFromMatrices
        geometry={grassGeo}
        material={mats.grass}
        matrices={grassMatrices}
        receiveShadow
      />
    </group>
  )
}
