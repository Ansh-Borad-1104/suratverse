// SuratMap.jsx — renders the realistic 3D map of Surat built from
// OpenStreetMap data (public/data/surat.json) using PBR materials.
//
// Layers (all using physically based materials from materials.js):
//   - Ground:        concrete plane (meter UVs)
//   - Water:         Tapi River (animated WaterSurface shader) + centerline
//   - Roads:         wet asphalt ribbons per road class
//   - Bridges:       concrete ribbons with a painted-metal character
//   - Buildings:     extruded footprints, split by district (old city = brick,
//                    Athwa / Adajan = tinted plaster), with tiled window grids
//                    on the walls and tile roofs on the caps (separate material
//                    groups). Rooftop water tanks + AC units are instanced.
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

// Road widths (meters) per OSM highway class.
const ROAD_STYLE = {
  motorway: { width: 10 },
  trunk: { width: 9 },
  primary: { width: 7 },
  secondary: { width: 5.5 },
  tertiary: { width: 4.5 },
  primary_link: { width: 3.5 },
  secondary_link: { width: 3.5 },
  tertiary_link: { width: 3 },
}

// District definitions: central disc = old city (brick), north = Athwa
// (warm plaster), south = Adajan (cool plaster). Gives the city visual variety.
function districtOf(cx, cz) {
  if (cx * cx + cz * cz < 700 * 700) return 'oldcity'
  if (cz < -150) return 'athwa'
  return 'adajan'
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

// Rewrite building UVs by material group:
//   group 0 (caps / roof): uv = (x, z)
//   group 1 (walls):       uv = (x, y)
function rewriteBuildingUVs(geo) {
  const pos = geo.attributes.position
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
  for (const group of geo.groups) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (group.materialIndex === 0) uv.setXY(i, x, z) // roof cap
      else uv.setXY(i, x, y) // wall
    }
  }
  geo.setAttribute('uv', uv)
}

// Build a merged extruded building geometry. UVs are rewritten per group so
// walls use (x, height) and roofs use (x, z) in meters. mergeGeometries is
// called with useGroups=true so caps (materialIndex 0) and walls (1) stay as
// separate material groups.
function buildingsGeometry(buildings) {
  const geos = []
  for (const b of buildings) {
    const shape = toShape(b.points)
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: b.height,
      bevelEnabled: false,
    })
    geo.rotateX(-Math.PI / 2) // lay extrusion up along world Y (base at y=0)
    rewriteBuildingUVs(geo)
    geos.push(geo)
  }
  return mergeGeometries(geos, true)
}

// Split buildings into district buckets (for per-district wall materials).
function partitionByDistrict(buildings) {
  const buckets = { oldcity: [], athwa: [], adajan: [] }
  for (const b of buildings) {
    let cx = 0
    let cz = 0
    for (const [x, z] of b.points) {
      cx += x
      cz += z
    }
    cx /= b.points.length
    cz /= b.points.length
    buckets[districtOf(cx, cz)].push(b)
  }
  return buckets
}

// Collect rooftop detail matrices (water tanks + AC units) from a sample of
// buildings.
function rooftopDetails(buildings) {
  const tanks = []
  const acs = []
  const tankGeo = new THREE.CylinderGeometry(1.6, 1.6, 3.2, 10)
  const acGeo = new THREE.BoxGeometry(2.2, 1.4, 1.6)
  let i = 0
  for (const b of buildings) {
    if (b.height < 8 || i % 3 !== 0) {
      i++
      continue
    }
    i++
    let cx = 0
    let cz = 0
    for (const [x, z] of b.points) {
      cx += x
      cz += z
    }
    cx /= b.points.length
    cz /= b.points.length
    tanks.push(new THREE.Matrix4().makeTranslation(cx, b.height + 1.6, cz))
    acs.push(
      new THREE.Matrix4()
        .makeTranslation(cx + 3, b.height + 0.7, cz + 2)
        .multiply(new THREE.Matrix4().makeRotationY(Math.random() * Math.PI))
    )
    if (tanks.length >= 60) break
  }
  return { tanks, acs, tankGeo, acGeo }
}

// Build merged ribbon geometry for a list of polylines.
function ribbonsGeometry(lines, width, y) {
  const geos = lines.map((pts) => ribbonGeometry(pts, width, y))
  return mergeGeometries(geos, false)
}

// Build merged flat geometry for water polygons.
function waterPolygonsGeometry(polygons) {
  const geos = polygons.map((pts) => {
    const shape = toShape(pts)
    const geo = new THREE.ShapeGeometry(shape)
    geo.rotateX(-Math.PI / 2)
    return geo
  })
  return mergeGeometries(geos, false)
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

    const buckets = partitionByDistrict(buildings)
    const rooftop = rooftopDetails(buildings)

    return {
      ground: (() => {
        const g = new THREE.PlaneGeometry(6000, 6000)
        g.rotateX(-Math.PI / 2)
        return setMeterUVs(g)
      })(),
      waterPolygons: waterPolygonsGeometry(water.polygons),
      waterLines: ribbonsGeometry(water.lines, 26, 0.05),
      bridges: ribbonsGeometry(bridges, 9, 0.6),
      roads: Object.entries(roadsByClass).map(([cls, lines]) => ({
        cls,
        geo: ribbonsGeometry(lines, ROAD_STYLE[cls]?.width ?? 4, 0.12),
      })),
      buildings: {
        oldcity: buildingsGeometry(buckets.oldcity),
        athwa: buildingsGeometry(buckets.athwa),
        adajan: buildingsGeometry(buckets.adajan),
      },
      rooftop,
      landmarks,
    }
  }, [data])

  // Per-district wall materials (cloned from the library, tinted per district).
  const wallMaterials = useMemo(() => {
    if (!mats) return null
    return {
      oldcity: mats.brick,
      athwa: (() => { const m = mats.plaster.clone(); m.color.set('#e8dcc0'); return m })(),
      adajan: (() => { const m = mats.plaster.clone(); m.color.set('#c9d2dc'); return m })(),
    }
  }, [mats])

  if (!data || !geometries || !mats || !wallMaterials) {
    // Loading state: show a plain ground plane.
    return (
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[6000, 6000]} />
        <meshStandardMaterial color="#6b8a5a" />
      </mesh>
    )
  }

  const { ground, waterPolygons, waterLines, bridges, roads, buildings, rooftop, landmarks } =
    geometries

  return (
    <group>
      {/* Ground: large concrete plane. */}
      <mesh geometry={ground} position={[0, -0.01, 0]} material={mats.ground} receiveShadow />

      {/* Water: Tapi River (animated shader) + centerline strips. */}
      <WaterSurface geometry={waterPolygons} y={0.06} />
      <mesh geometry={waterLines} position={[0, 0.05, 0]} receiveShadow>
        <meshStandardMaterial color="#2f6cb0" roughness={0.2} metalness={0.1} />
      </mesh>

      {/* Roads: wet asphalt, one mesh per road class. */}
      {roads.map((r) => (
        <mesh key={r.cls} geometry={r.geo} material={mats.road} receiveShadow />
      ))}

      {/* Bridges: concrete with a painted-metal character. */}
      <mesh geometry={bridges} material={mats.bridge} castShadow receiveShadow />

      {/* Buildings: one merged mesh per district, [roof, wall] material groups. */}
      {Object.entries(buildings).map(([district, geo]) => (
        <mesh
          key={district}
          geometry={geo}
          material={[mats.roof, wallMaterials[district]]}
          castShadow
          receiveShadow
        />
      ))}

      {/* Rooftop details: water tanks + AC units (instanced). */}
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

      {/* Landmarks: marked points with labels. */}
      {landmarks.map((lm) => (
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
