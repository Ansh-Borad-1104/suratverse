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

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useSettings } from '../store/settings.js'
import { useMaterials } from './materials.js'
import InstancedMeshFromMatrices from './InstancedMesh.jsx'
import { resolveLanduse, mulberry32 } from './landuse.js'
import { terrainHeight, WATER_Y } from './terrain.js'

// Return a non-indexed geometry (converted only if it has an index), so
// mergeGeometries always sees compatible attributes across trunk + foliage.
function nonIndexed(geo) {
  return geo.index ? geo.toNonIndexed() : geo
}

// Build an organic, sculpted tree geometry with two material groups:
//   group 0 = bark (trunk + branches), group 1 = leaf (canopy blobs).
//
// Nothing here is a cone or a sphere: the trunk is a tapered, slightly bent
// stack of rings, branches are tapered cylinders that fan out from the trunk at
// different heights and angles, and the canopy is a cluster of noise-deformed
// icospheres sitting at the branch tips. `detailed` controls how many blobs and
// branch levels are generated (near LOD vs far LOD).
function makeTreeGeometry(detailed) {
  const rand = mulberry32(detailed ? 20261 : 7771)
  const bark = []
  const leaf = []

  const TRUNK_H = detailed ? 5.4 : 5.0
  const TRUNK_R = detailed ? 0.42 : 0.4

  // --- Trunk: 5 stacked tapered rings, leaning slightly so it is never a
  // straight cylinder.
  const rings = detailed ? 5 : 3
  const lean = (rand() - 0.5) * 0.5
  const leanZ = (rand() - 0.5) * 0.5
  let previous = null
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1)
    const y = t * TRUNK_H
    const r = TRUNK_R * (1 - t * 0.62) * (1 + (rand() - 0.5) * 0.14)
    const ring = new THREE.CylinderGeometry(r * 0.92, r, TRUNK_H / (rings - 1), detailed ? 9 : 6, 1)
    ring.translate(lean * y * 0.35, y + TRUNK_H / (rings - 1) / 2, leanZ * y * 0.35)
    bark.push(nonIndexed(ring))
    previous = { y, r, x: lean * y * 0.35, z: leanZ * y * 0.35 }
  }
  const crownBase = previous || { y: TRUNK_H, r: TRUNK_R, x: 0, z: 0 }

  // --- Branches: tapered cylinders from the upper trunk, fanning outward.
  const branches = detailed ? 5 : 3
  const tips = []
  for (let b = 0; b < branches; b++) {
    const angle = (b / branches) * Math.PI * 2 + rand() * 0.7
    const startT = 0.52 + rand() * 0.34
    const startY = crownBase.y * startT
    const len = (detailed ? 2.4 : 1.9) + rand() * 1.5
    const tilt = 0.55 + rand() * 0.45
    const radius = crownBase.r * (0.5 - startT * 0.18)

    const geo = new THREE.CylinderGeometry(radius * 0.42, radius, len, detailed ? 7 : 5, 1)
    // Stand the cylinder up from its base, then tip it outward.
    geo.translate(0, len / 2, 0)
    geo.rotateZ(-tilt)
    geo.rotateY(angle)
    geo.translate(crownBase.x * startT, startY, crownBase.z * startT)
    bark.push(nonIndexed(geo))

    const tipX = crownBase.x * startT + Math.cos(angle) * Math.sin(tilt) * len
    const tipZ = crownBase.z * startT + Math.sin(angle) * Math.sin(tilt) * len
    const tipY = startY + Math.cos(tilt) * len
    tips.push([tipX, tipY, tipZ])
  }

  // --- Canopy: deformed icosphere blobs at the branch tips plus a crown.
  const blobs = detailed ? 8 : 3
  const centers = []
  for (let i = 0; i < blobs; i++) {
    if (i < tips.length) {
      centers.push(tips[i])
    } else {
      const a = rand() * Math.PI * 2
      const r = rand() * 1.6
      centers.push([
        crownBase.x + Math.cos(a) * r,
        crownBase.y + 1.2 + rand() * 2.0,
        crownBase.z + Math.sin(a) * r,
      ])
    }
  }
  for (const [cx, cy, cz] of centers) {
    const radius = (detailed ? 1.5 : 2.2) + rand() * 0.9
    const blob = new THREE.IcosahedronGeometry(radius, detailed ? 2 : 1)
    // Squash and deform the ball so the canopy is irregular, never a sphere.
    const pos = blob.attributes.position
    const squash = 0.72 + rand() * 0.3
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const n =
        1 +
        0.22 * Math.sin(x * 2.1 + cy) * Math.cos(z * 1.7 - cy) +
        0.12 * Math.sin(y * 3.3 + x)
      pos.setXYZ(i, x * n, y * n * squash, z * n)
    }
    pos.needsUpdate = true
    blob.computeVertexNormals()
    blob.translate(cx, cy + radius * 0.35, cz)
    leaf.push(nonIndexed(blob))
  }

  // Merge into two groups: bark (0) then leaf (1).
  const barkGeo = mergeGeometries(bark, false)
  const leafGeo = mergeGeometries(leaf, false)
  barkGeo.clearGroups()
  leafGeo.clearGroups()
  barkGeo.addGroup(0, barkGeo.attributes.position.count, 0)
  leafGeo.addGroup(0, leafGeo.attributes.position.count, 1)
  return mergeGeometries([barkGeo, leafGeo], false)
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
      positions.map((p, i) => {
        const r = (Math.sin(i * 12.9898) * 43758.5453) % 1
        const rr = r < 0 ? r + 1 : r
        return {
          // Sit on the terrain (not on a flat plane), slightly buried.
          pos: new THREE.Vector3(p[0], terrainHeight(p[0], p[1]) - 0.15, p[1]),
          scale: 0.95 + rr * 0.85,
          rotY: rr * Math.PI * 2,
          // Per-tree canopy tint keeps a stand of trees from looking cloned.
          tint: new THREE.Color().setHSL(0.24 + rr * 0.06, 0.34 + rr * 0.2, 0.34 + rr * 0.14),
          phase: i * 0.7,
          speed: 0.6 + (i % 4) * 0.2,
        }
      }),
    [positions]
  )

  // Apply the per-instance canopy tint once.
  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh || !trees.length) return
    for (let i = 0; i < trees.length; i++) mesh.setColorAt(i, trees[i].tint)
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [trees])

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
      const sway = Math.sin(performance.now() * 0.001 * t.speed + t.phase) * 0.045
      dummy.position.copy(t.pos)
      dummy.rotation.set(sway * 0.6, t.rotY, sway)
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

// --- Foreground scrub -------------------------------------------------------
// The opening view looks across a wide, open river bank. Without ground cover
// that bank reads as an empty khaki plane, so this layer scatters organic
// bushes (noise-deformed icospheres, per-instance tint and non-uniform scale)
// and a few rocks across the bank in front of the camera. Both are instanced
// and shadow-casting, which is what puts dappled shadows and scale cues into
// the foreground.

const HERO = { x: -1560, z: -3105 }
const SCRUB_RADIUS = 420
const DROP_CLEAR = { x: -1586, z: -3128, r: 26 }

// A lumpy bush: an icosahedron whose vertices are pushed in and out by smooth
// noise, so the silhouette is never a clean geometric sphere.
function makeBushGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 2)
  const pos = geo.attributes.position
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const n =
      Math.sin(v.x * 2.7 + 1.3) * Math.cos(v.z * 2.1 - 0.7) * 0.22 +
      Math.sin(v.y * 3.9 + v.x * 1.7) * 0.1
    v.multiplyScalar(1 + n)
    // Squash slightly: bushes are wider than they are tall.
    v.y *= 0.82
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  return geo
}

function makeRockGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 1)
  const pos = geo.attributes.position
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const n =
      Math.sin(v.x * 5.1 + 0.4) * 0.16 + Math.cos(v.z * 4.3 - 1.1) * 0.12 + Math.sin(v.y * 6.2) * 0.08
    v.multiplyScalar(1 + n)
    pos.setXYZ(i, v.x, v.y * 0.62, v.z)
  }
  geo.computeVertexNormals()
  return geo
}

function makeScrubPositions(seed, count) {
  const rand = mulberry32(seed)
  const out = []
  for (let i = 0; i < count * 3 && out.length < count; i++) {
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(rand()) * SCRUB_RADIUS
    const x = HERO.x + Math.cos(a) * r
    const z = HERO.z + Math.sin(a) * r
    const y = terrainHeight(x, z)
    if (y < WATER_Y + 0.55) continue // never in the river
    if (Math.hypot(x - DROP_CLEAR.x, z - DROP_CLEAR.z) < DROP_CLEAR.r) continue
    out.push({ x, y, z, a: rand(), b: rand(), c: rand() })
  }
  return out
}

function ScrubLayer({ items, geometry, material, tint, scaleRange }) {
  const ref = useRef()
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh || !items.length) return
    const col = new THREE.Color()
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      const s = scaleRange[0] + it.a * (scaleRange[1] - scaleRange[0])
      dummy.position.set(it.x, it.y + s * 0.28, it.z)
      dummy.rotation.set(it.b * 0.2 - 0.1, it.c * Math.PI * 2, it.a * 0.2 - 0.1)
      dummy.scale.set(s * (0.85 + it.b * 0.5), s * (0.7 + it.c * 0.4), s * (0.85 + it.a * 0.5))
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      // Per-instance colour break-up: dry, dusty bushes next to greener ones.
      col.setHSL(tint.h + (it.b - 0.5) * tint.hVar, tint.s + (it.a - 0.5) * 0.18,
        tint.l + (it.c - 0.5) * tint.lVar)
      mesh.setColorAt(i, col)
    }
    mesh.count = items.length
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [items, dummy, tint, scaleRange])

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, Math.max(items.length, 1)]}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
}

function GroundCover({ materials, density }) {
  const bushGeo = useMemo(() => makeBushGeometry(), [])
  const rockGeo = useMemo(() => makeRockGeometry(), [])
  const bushes = useMemo(() => makeScrubPositions(4711, Math.round(3200 * density)), [density])
  const rocks = useMemo(() => makeScrubPositions(9013, Math.round(260 * density)), [density])

  return (
    <group>
      <ScrubLayer
        items={bushes}
        geometry={bushGeo}
        material={materials.leaf}
        tint={{ h: 0.235, hVar: 0.045, s: 0.34, l: 0.36, lVar: 0.18 }}
        scaleRange={[0.7, 2.2]}
      />
      <ScrubLayer
        items={rocks}
        geometry={rockGeo}
        material={materials.bank}
        tint={{ h: 0.09, hVar: 0.02, s: 0.1, l: 0.52, lVar: 0.2 }}
        scaleRange={[0.4, 1.5]}
      />
    </group>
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
  // A stand of trees on the near bank: without these the opening shot has no
  // vertical greenery in the foreground, only low scrub.
  const bankTrees = useMemo(
    () =>
      makeScrubPositions(7781, 110)
        .filter((p) => Math.hypot(p.x - DROP_CLEAR.x, p.z - DROP_CLEAR.z) > 40)
        .map((p) => [p.x, p.z]),
    []
  )

  const trees = useMemo(() => {
    // The river-bank / park belt is always drawn (up to GREEN_BELT entries) so
    // greenery is visible from the water even at the low preset.
    const belt = sampleEvenly(treePools.belt, Math.min(GREEN_BELT, treeCount))
    const rest = sampleEvenly(treePools.roadside, Math.max(treeCount - belt.length, 0))
    return belt.concat(rest, bankTrees)
  }, [treePools, treeCount, bankTrees])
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
      dummy.position.set(p[0], terrainHeight(p[0], p[1]) + 0.05, p[1])
      dummy.rotation.set(0, Math.random() * Math.PI, 0)
      dummy.scale.setScalar(0.9 + Math.random() * 0.4)
      dummy.updateMatrix()
      out.push(dummy.matrix.clone())
    }
    return out
  }, [grass])

  if (trees.length && typeof window !== 'undefined' && !window.__vegInfo) {
    window.__vegInfo = true
    // Diagnostics: how much greenery is actually inside the opening shot.
    let near = 0
    for (const t of trees) if (Math.hypot(t[0] + 1620, t[1] + 3170) < 900) near++
    console.info(
      '[veg] trees', trees.length, 'bank', bankTrees.length, 'near view', near,
      'grass', grass.length, 'pools', treePools.belt.length, treePools.roadside.length
    )
  }
  if (!data || !ready || !mats || trees.length === 0) return null

  return (
    <group>
      {/* Trees: detailed layer (near camera) + simple LOD layer (far). */}
      <TreeLayer positions={trees} materials={mats} detailed />
      <TreeLayer positions={trees} materials={mats} detailed={false} />

      {/* Bushes and rocks: organic ground cover around the opening shot. */}
      <GroundCover materials={mats} density={treeCount >= 5000 ? 1 : 0.55} />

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
