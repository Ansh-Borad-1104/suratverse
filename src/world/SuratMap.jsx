// SuratMap.jsx — renders the realistic 3D map of Surat built from
// OpenStreetMap data (public/data/surat.json) using PBR materials.
//
// Layers (all using physically based materials from materials.js):
//   - Ground:        dry tan/grey land plane (meter UVs)
//   - Landuse:       parks, gardens and open fields (see landuse.js)
//   - Water:         the Tapi River — wide river surface derived from the OSM
//                    river centrelines plus the OSM water polygons, sunk into
//                    a shallow channel with earth banks
//   - Roads:         asphalt ribbons with per-class widths and dashed lane
//                    markings on trunk/primary/secondary roads
//   - Bridges:       concrete ribbons with a painted-metal character
//   - Buildings:     every extruded OSM footprint, with storey-based heights,
//                    brick/plaster facades split into five tints, tiled window
//                    grids on the walls, tile roofs and rooftop units
//   - Landmarks:     marked points with labels
//
// World-space UVs are generated in meters so the tileable textures repeat at
// correct world scale (windows ~3 m apart, roof tiles ~5 m, etc.).

import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Html } from '@react-three/drei'
import { WaterSurface } from './Water.jsx'
import InstancedMeshFromMatrices from './InstancedMesh.jsx'
import { useMaterials } from './materials.js'
import { resolveLanduse } from './landuse.js'

// Road widths (meters) per OSM highway class. Motorways and trunks are wide
// arterials, tertiary roads are narrow lanes.
const ROAD_STYLE = {
  motorway: { width: 18, lanes: true },
  trunk: { width: 15, lanes: true },
  primary: { width: 12, lanes: true },
  secondary: { width: 9, lanes: true },
  tertiary: { width: 6.5, lanes: false },
  primary_link: { width: 6, lanes: false },
  secondary_link: { width: 6, lanes: false },
  tertiary_link: { width: 5, lanes: false },
}

// The Tapi is ~200 m wide through the city; tributaries and canals are much
// narrower. Width is picked per OSM centreline from its length.
const RIVER_HALF_WIDTH = 95
const CANAL_HALF_WIDTH = 28
const RIVER_Y = 0.35 // water surface, sunk slightly below the ground
const BANK_DROP = 2.2 // how far the bank slope falls away below the water

// OSM's default height when a building has no height/levels tag.
const DEFAULT_BUILDING_HEIGHT = 10

// Facade tints. Every building gets one of these, so the old city reads as
// warm brick/ochre and the newer districts as cool plaster.
const WALL_STYLES = {
  brick: { base: 'brick', tint: '#c8998a' },
  ochre: { base: 'plaster', tint: '#d8b183' },
  sand: { base: 'plaster', tint: '#d6c9a4' },
  cool: { base: 'plaster', tint: '#a9b8c0' },
  rose: { base: 'brick', tint: '#c58f84' },
}

// Deterministic 0..1 hash so heights/tints are stable between reloads.
function hash01(i) {
  let h = Math.imul((i | 0) ^ 0x9e3779b9, 2246822519)
  h ^= h >>> 13
  h = Math.imul(h, 3266489917)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

// Convert a flat [x, z] polygon into a 2D THREE.Shape (z negated for mapping).
function toShape(points) {
  const shape = new THREE.Shape()
  points.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z)
    else shape.lineTo(x, -z)
  })
  return shape
}

// Rewrite a geometry's UVs to world-space meters (uv = x, z).
function setMeterUVs(geo) {
  const pos = geo.attributes.position
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i), pos.getZ(i))
  }
  geo.setAttribute('uv', uv)
  return geo
}

function polylineLength(points) {
  let len = 0
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  }
  return len
}

// Buffer a polyline into a water strip: two rows of vertices (left/right bank)
// triangulated directly. Buffering into a *ring* and running earcut fails on
// curvy rivers, where the offset outline self-intersects.
function riverStrip(points, halfWidth, y) {
  const positions = []
  const uvs = []
  const indices = []
  const left = []
  const right = []
  let accum = 0
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    let dx = next[0] - prev[0]
    let dz = next[1] - prev[1]
    const len = Math.hypot(dx, dz) || 1
    dx /= len
    dz /= len
    const nx = -dz
    const nz = dx
    const [x, z] = points[i]
    const lx = x + nx * halfWidth
    const lz = z + nz * halfWidth
    const rx = x - nx * halfWidth
    const rz = z - nz * halfWidth
    left.push([lx, lz])
    right.push([rx, rz])
    positions.push(lx, y, lz, rx, y, rz)
    uvs.push(lx, lz, rx, rz)
    if (i > 0) accum += Math.hypot(x - prev[0], z - prev[1])
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = i * 2
    const b = i * 2 + 1
    const c = (i + 1) * 2
    const d = (i + 1) * 2 + 1
    indices.push(a, c, b, b, c, d)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return { geo, left, right }
}

// Earth banks for one bank line: top edge on the water line, bottom edge pushed
// outward and dropped below the ground so the river sits in a real channel.
function bankStrip(edge, other, y) {
  const positions = []
  const indices = []
  for (let i = 0; i < edge.length; i++) {
    const [x, z] = edge[i]
    const [ox, oz] = other[Math.min(i, other.length - 1)]
    let dx = x - ox
    let dz = z - oz
    const len = Math.hypot(dx, dz) || 1
    dx /= len
    dz /= len
    positions.push(x, y - 0.02, z)
    positions.push(x + dx * 8, -BANK_DROP, z + dz * 8)
  }
  for (let i = 0; i < edge.length - 1; i++) {
    const a = i * 2
    const b = i * 2 + 1
    const c = (i + 1) * 2
    const d = (i + 1) * 2 + 1
    indices.push(a, b, c, b, d, c)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  setMeterUVs(geo)
  return geo
}

// Merge two optional geometries, tolerating nulls.
function bankBanksMerge(a, b) {
  if (a && b) return mergeGeometries([a, b], false)
  return a || b || null
}

// Merge buffers of river strips into one water geometry + one bank geometry.
function buildRiver(lines, clearanceAt) {
  const water = []
  const banks = []
  let rivers = 0
  let canals = 0
  for (const line of lines) {
    if (!line || line.length < 2) continue
    const { kind, half } = clearanceAt
      ? classifyWaterLine(line, clearanceAt)
      : { kind: 'canal', half: CANAL_HALF_WIDTH }
    if (kind === 'river') rivers += 1
    else canals += 1
    const strip = riverStrip(line, half, RIVER_Y)
    water.push(strip.geo)
    banks.push(bankStrip(strip.left, strip.right, RIVER_Y))
    banks.push(bankStrip(strip.right, strip.left, RIVER_Y))
  }
  return {
    water: water.length ? mergeGeometries(water, false) : null,
    banks: banks.length ? mergeGeometries(banks, false) : null,
    rivers,
    canals,
  }
}

// Build a flat ribbon (strip) along a polyline, for roads/bridges. UVs are
// generated in meters: u = distance along the road, v = across the width.
function ribbonGeometry(points, width, y) {
  const positions = []
  const uvs = []
  const indices = []
  let accum = 0
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i]
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    let dx = next[0] - prev[0]
    let dz = next[1] - prev[1]
    const len = Math.hypot(dx, dz) || 1
    dx /= len
    dz /= len
    const nx = -dz
    const nz = dx
    const half = width / 2
    positions.push(x + nx * half, y, z + nz * half)
    positions.push(x - nx * half, y, z - nz * half)
    uvs.push(accum, 0, accum, 1)
    if (i > 0) accum += Math.hypot(x - prev[0], z - prev[1])
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = i * 2
    const b = i * 2 + 1
    const c = (i + 1) * 2
    const d = (i + 1) * 2 + 1
    indices.push(a, c, b, b, c, d)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Merge a list of polylines into one ribbon geometry.
function ribbonsGeometry(lines, width, y) {
  const geos = lines.map((pts) => ribbonGeometry(pts, width, y))
  return mergeGeometries(geos, false)
}

// Merge a list of [x, z] polygons into one flat horizontal geometry.
function polygonsGeometry(polygons) {
  const geos = polygons.map((pts) => {
    const geo = new THREE.ShapeGeometry(toShape(pts))
    geo.rotateX(-Math.PI / 2)
    setMeterUVs(geo)
    return geo
  })
  return geos.length ? mergeGeometries(geos, false) : null
}

// Sloped earth banks around every water polygon: the top edge sits at the
// water line, the bottom edge is pushed outward and dropped below the ground so
// the river reads as a carved channel instead of a plane floating on the land.
function bankGeometry(polygons) {
  const geos = []
  for (const ring of polygons) {
    if (!ring || ring.length < 4) continue
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length

    const positions = []
    const indices = []
    const n = ring.length
    for (let i = 0; i < n; i++) {
      const [x, z] = ring[i]
      let dx = x - cx
      let dz = z - cz
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
      positions.push(x, RIVER_Y - 0.01, z) // top edge, at the water line
      positions.push(x + dx * 7, -BANK_DROP, z + dz * 7) // bottom edge, inland
    }
    for (let i = 0; i < n; i++) {
      const a = i * 2
      const b = i * 2 + 1
      const c = ((i + 1) % n) * 2
      const d = ((i + 1) % n) * 2 + 1
      indices.push(a, b, c, b, d, c)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geo.setIndex(indices)
    geo.computeVertexNormals()
    setMeterUVs(geo)
    geos.push(geo)
  }
  return geos.length ? mergeGeometries(geos, false) : null
}

// Rewrite building UVs by material group:
//   group 0 (caps / roof): uv = (x, z)
//   group 1 (walls):       uv = (along the facade, y)
function rewriteBuildingUVs(geo) {
  const pos = geo.attributes.position
  const nrm = geo.attributes.normal
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
  for (const group of geo.groups) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (group.materialIndex === 0) {
        uv.setXY(i, x, z) // roof cap: plan projection
        continue
      }
      // Wall: project the facade texture along the dominant horizontal axis of
      // the face normal so windows never stretch into stripes.
      const ax = nrm ? Math.abs(nrm.getX(i)) : 1
      const az = nrm ? Math.abs(nrm.getZ(i)) : 0
      uv.setXY(i, ax > az ? z : x, y)
    }
  }
  geo.setAttribute('uv', uv)
}

// Build a merged extruded building geometry. mergeGeometries with
// useGroups=true assigns materialIndex = input index (0..N-1), which would
// cause every building after the first two to be skipped by our 2-material
// [roof, wall] mesh. Instead merge without groups and rebuild the caps (0) and
// walls (1) groups from the source geometries.
function buildingsGeometry(buildings) {
  const geos = []
  for (const b of buildings) {
    const shape = toShape(b.points)
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: b.renderHeight,
      bevelEnabled: false,
    })
    geo.rotateX(-Math.PI / 2) // lay extrusion up along world Y (base at y=0)
    rewriteBuildingUVs(geo)
    geos.push(geo)
  }
  if (geos.length === 0) return null
  const merged = mergeGeometries(geos, false)
  if (!merged) return null
  merged.clearGroups()
  let offset = 0
  for (const g of geos) {
    for (const grp of g.groups) {
      merged.addGroup(offset + grp.start, grp.count, grp.materialIndex)
    }
    offset += g.attributes.position.count
  }
  return merged
}

// Distance (in metres) from every building to the nearest river centreline
// sample, so we can treat the dense riverside belt as the old city.
function makeRiverProximity(samples) {
  const CELL = 500
  const grid = new Map()
  samples.forEach(([x, z]) => {
    const key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL)
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key).push([x, z])
  })
  return (x, z) => {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    let best = Infinity
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const cell = grid.get(cx + i + ',' + (cz + j))
        if (!cell) continue
        for (const [sx, sz] of cell) {
          const d = (sx - x) * (sx - x) + (sz - z) * (sz - z)
          if (d < best) best = d
        }
      }
    }
    return Math.sqrt(best)
  }
}

// Inverse proximity: distance from any point to the nearest building vertex.
// Used to tell a real river (wide, clear of buildings) from a canal or drain
// that runs between houses — length alone is a bad classifier, because OSM
// splits the Tapi into many ways and some canals are longer than 3 km.
function makeBuildingProximity(buildings) {
  const CELL = 120
  const grid = new Map()
  for (const b of buildings) {
    for (const [x, z] of b.points) {
      const key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL)
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push([x, z])
    }
  }
  return (x, z, limit = 4) => {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    let best = limit * limit * CELL * CELL
    for (let i = -limit; i <= limit; i++) {
      for (let j = -limit; j <= limit; j++) {
        const cell = grid.get(cx + i + ',' + (cz + j))
        if (!cell) continue
        for (const [sx, sz] of cell) {
          const d = (sx - x) * (sx - x) + (sz - z) * (sz - z)
          if (d < best) best = d
        }
      }
    }
    return Math.sqrt(best)
  }
}

// Classify one water centreline and pick its half width:
//   - a river keeps a wide, building-free corridor (>= 80 m at the 20th
//     percentile), so it gets the full RIVER_HALF_WIDTH;
//   - anything tighter than that is a canal / drain and stays narrow, so the
//     water never swallows the buildings mapped along its banks.
function classifyWaterLine(line, clearanceAt) {
  const step = Math.max(1, Math.floor(line.length / 40))
  const samples = []
  for (let i = 0; i < line.length; i += step) {
    samples.push(clearanceAt(line[i][0], line[i][1]))
  }
  samples.sort((a, b) => a - b)
  const p20 = samples.length ? samples[Math.floor(samples.length * 0.2)] : 0
  if (p20 >= 80) {
    return { kind: 'river', half: Math.min(RIVER_HALF_WIDTH, Math.max(45, p20 * 0.85)) }
  }
  return { kind: 'canal', half: CANAL_HALF_WIDTH }
}

// Assign every building a render height and a facade style.
//   - real height tags are kept as-is;
//   - the OSM default (10 m) is replaced with a plausible storey count
//     (3.6 m per floor), with the riverside old city taller;
//   - the facade tint is chosen from the district and a stable hash.
function annotateBuildings(buildings, riverDistance) {
  const out = buildings.map((b, i) => {
    const r = hash01(i)
    const riverside = riverDistance ? riverDistance(b.points[0][0], b.points[0][1]) < 900 : false
    let height = b.height
    if (!height || Math.abs(height - DEFAULT_BUILDING_HEIGHT) < 0.01) {
      const floors = 2 + Math.floor(r * 5) // 2..6 storeys
      height = floors * 3.6
    }
    if (riverside) height *= 1.35
    let style
    if (riverside) {
      style = r < 0.45 ? 'brick' : r < 0.75 ? 'ochre' : 'rose'
    } else {
      style = r < 0.4 ? 'sand' : r < 0.75 ? 'cool' : 'ochre'
    }
    return { ...b, renderHeight: height, style, riverside }
  })
  return out
}

// Rooftop units (water tanks + AC boxes) for buildings tall enough to show
// them from the street. Sampled with a stride so they spread across the city.
function rooftopDetails(buildings) {
  const tanks = []
  const acs = []
  const waterTanks = []
  const tankGeo = new THREE.CylinderGeometry(1.6, 1.6, 3.2, 10)
  const acGeo = new THREE.BoxGeometry(2.2, 1.4, 1.6)
  const bigTankGeo = new THREE.CylinderGeometry(2.4, 2.4, 4.4, 12)

  for (const b of buildings) {
    if (b.renderHeight < 8) continue
    let cx = 0
    let cz = 0
    for (const [x, z] of b.points) {
      cx += x
      cz += z
    }
    cx /= b.points.length
    cz /= b.points.length
    const top = b.renderHeight
    const r = hash01(Math.round(cx + cz))
    if (r < 0.45 && tanks.length < 900) {
      tanks.push(new THREE.Matrix4().makeTranslation(cx, top + 1.6, cz))
      acs.push(
        new THREE.Matrix4()
          .makeTranslation(cx + 3, top + 0.7, cz + 2)
          .multiply(new THREE.Matrix4().makeRotationY(r * Math.PI))
      )
    } else if (r > 0.92 && waterTanks.length < 220) {
      waterTanks.push(new THREE.Matrix4().makeTranslation(cx, top + 2.6, cz))
    }
  }
  return { tanks, acs, waterTanks, tankGeo, acGeo, bigTankGeo }
}

export default function SuratMap() {
  const [data, setData] = useState(null)
  const { mats } = useMaterials()

  useEffect(() => {
    fetch('/data/surat.json')
      .then((res) => res.json())
      .then(setData)
      .catch((err) => console.error('Failed to load surat.json', err))
  }, [])

  // Precompute geometries once data is loaded.
  const geometries = useMemo(() => {
    if (!data) return null
    const { water, bridges, roads, buildings, landmarks } = data.layers

    const roadsByClass = {}
    for (const r of roads) {
      ;(roadsByClass[r.class] ||= []).push(r.points)
    }

    // River centrelines become wide water strips; the OSM water polygons are
    // rendered as lakes on top of them. Each centreline is classified as a
    // river or a canal from how much building-free space it has around it.
    const buildingClearance = makeBuildingProximity(buildings)
    const river = buildRiver(water.lines || [], buildingClearance)
    const lakePolys = water.polygons || []
    const lakeBanks = bankGeometry(lakePolys)
    const banks = bankBanksMerge(river.banks, lakeBanks)

    const riverSamples = []
    for (const line of water.lines || []) for (const p of line) riverSamples.push(p)
    const riverDistance = riverSamples.length ? makeRiverProximity(riverSamples) : null

    const annotated = annotateBuildings(buildings, riverDistance)

    const buckets = {}
    for (const b of annotated) {
      ;(buckets[b.style] ||= []).push(b)
    }
    const buildingGeoms = {}
    for (const [style, list] of Object.entries(buckets)) {
      buildingGeoms[style] = buildingsGeometry(list)
    }

    const landuse = resolveLanduse(data)

    return {
      // Ground plane at y = 0, sized to cover the full OSM map extent.
      ground: (() => {
        const g = new THREE.PlaneGeometry(40000, 40000)
        g.rotateX(-Math.PI / 2)
        return setMeterUVs(g)
      })(),
      riverGeometry: river.water,
      lakeGeometry: polygonsGeometry(lakePolys),
      banks,
      bridges: ribbonsGeometry(bridges, 9, 0.6),
      roads: Object.entries(roadsByClass).map(([cls, lines]) => {
        const style = ROAD_STYLE[cls] || { width: 5, lanes: false }
        return {
          cls,
          width: style.width,
          geo: ribbonsGeometry(lines, style.width, 0.12),
          lanes: style.lanes
            ? mergeGeometries(
                lines.map((pts) => ribbonGeometry(pts, 0.5, 0.14)),
                false
              )
            : null,
        }
      }),
      buildings: buildingGeoms,
      rooftop: rooftopDetails(annotated),
      landmarkLabels: landmarks,
      parks: landuse.parks.map((p) => ({ ...p, geo: polygonsGeometry([p.points]) })),
      fields: landuse.fields.map((f) => polygonsGeometry([f.points])),
      stats: {
        buildings: annotated.length,
        roads: roads.length,
        riverside: annotated.filter((b) => b.riverside).length,
        parks: landuse.parks.length,
        fields: landuse.fields.length,
        waterPolygons: lakePolys.length + (water.lines || []).length,
        rivers: river.rivers,
        canals: river.canals,
      },
    }
  }, [data])

  // Wall materials: one clone per facade tint.
  const wallMaterials = useMemo(() => {
    if (!mats) return null
    const out = {}
    for (const [style, cfg] of Object.entries(WALL_STYLES)) {
      const base = cfg.base === 'brick' ? mats.brick : mats.plaster
      const m = base.clone()
      m.color.set(cfg.tint)
      out[style] = m
    }
    return out
  }, [mats])

  if (!data || !geometries || !mats || !wallMaterials) {
    // Loading state: plain muted ground plane at y = 0.
    return (
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[40000, 40000]} />
        <meshStandardMaterial color="#a89a84" />
      </mesh>
    )
  }

  const {
    ground,
    riverGeometry,
    lakeGeometry,
    banks,
    bridges,
    roads,
    buildings,
    rooftop,
    landmarkLabels,
    parks,
    fields,
  } = geometries

  return (
    <group>
      {/* Dry land. */}
      <mesh geometry={ground} position={[0, 0, 0]} material={mats.ground} receiveShadow />

      {/* Parks and open fields. */}
      {parks.map((p, i) =>
        p.geo ? (
          <mesh
            key={`park-${i}`}
            geometry={p.geo}
            position={[0, 0.06, 0]}
            material={mats.park}
            receiveShadow
          />
        ) : null
      )}
      {fields.map((geo, i) =>
        geo ? (
          <mesh
            key={`field-${i}`}
            geometry={geo}
            position={[0, 0.05, 0]}
            material={mats.field}
            receiveShadow
          />
        ) : null
      )}

      {/* The Tapi River: wide water surface in a shallow channel with banks. */}
      <WaterSurface geometry={riverGeometry} y={RIVER_Y} />
      <WaterSurface geometry={lakeGeometry} y={RIVER_Y - 0.04} />
      {banks && <mesh geometry={banks} material={mats.bank} receiveShadow />}

      {/* Roads: one mesh per class, with dashed lane markings on the majors. */}
      {roads.map((r) => (
        <group key={r.cls}>
          <mesh geometry={r.geo} material={mats.road} receiveShadow />
          {r.lanes && <mesh geometry={r.lanes} material={mats.lane} />}
        </group>
      ))}

      {/* Bridges: concrete decks over the river. */}
      <mesh geometry={bridges} material={mats.bridge} castShadow receiveShadow />

      {/* Buildings: one merged mesh per facade tint, [roof, wall] groups. */}
      {Object.entries(buildings)
        .filter(([, geo]) => geo)
        .map(([style, geo]) => (
          <mesh
            key={style}
            geometry={geo}
            material={[mats.roof, wallMaterials[style]]}
            castShadow
            receiveShadow
          />
        ))}

      {/* Rooftop units. */}
      <InstancedMeshFromMatrices
        geometry={rooftop.tankGeo}
        material={mats.metal}
        matrices={rooftop.tanks}
      />
      <InstancedMeshFromMatrices
        geometry={rooftop.acGeo}
        material={mats.metal}
        matrices={rooftop.acs}
      />
      <InstancedMeshFromMatrices
        geometry={rooftop.bigTankGeo}
        material={mats.metal}
        matrices={rooftop.waterTanks}
      />

      {/* Landmarks: marked points with labels. */}
      {landmarkLabels.map((lm) => (
        <group key={lm.name} position={[lm.x, 0, lm.z]}>
          <mesh position={[0, 12, 0]} castShadow material={mats.metal}>
            <cylinderGeometry args={[0.3, 0.3, 2, 8]} />
          </mesh>
          <mesh position={[0, 13.5, 0]} castShadow>
            <sphereGeometry args={[1.1, 12, 12]} />
            <meshStandardMaterial color="#d32f2f" roughness={0.5} />
          </mesh>
          <Html position={[0, 16, 0]} center distanceFactor={250} occlude={false}>
            <div
              style={{
                whiteSpace: 'nowrap',
                background: 'rgba(20,20,20,0.75)',
                color: '#fff',
                fontSize: '12px',
                fontFamily: 'sans-serif',
                padding: '2px 6px',
                borderRadius: '4px',
                pointerEvents: 'none',
              }}
            >
              {lm.name}
              {lm.approximate ? ' *' : ''}
            </div>
          </Html>
        </group>
      ))}
    </group>
  )
}
