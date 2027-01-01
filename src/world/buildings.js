// buildings.js — procedural, non-boxy buildings for the Surat world.
//
// Every OSM footprint is extruded, but no two buildings are built the same
// way. Per building we pick, from a stable hash of its footprint:
//
//   - a height (OSM `height` tag where present, otherwise 2–6 storeys of
//     3.6 m, taller in the riverside old city — see annotateBuildings);
//   - chamfered edges everywhere (ExtrudeGeometry bevel: 0.22–0.4 m);
//   - an optional setback: taller blocks are stacked from two footprints, the
//     upper one inset 10–22 % toward the centroid;
//   - a roof treatment: flat with a parapet wall, a hipped roof (fan of
//     triangles to a ridge apex), or a bare flat roof that carries the
//     instanced water tanks / AC units from SuratMap;
//   - a facade phase so the window grid of neighbouring buildings never
//     lines up, plus a small per-building UV scale;
//   - a subtle wall bulge (a few centimetres) driven by a sine of the height,
//     so walls read as hand-built masonry rather than CAD boxes.
//
// Two detail levels are produced:
//   - "near"  (within NEAR_RADIUS of the opening view): bevel, setbacks,
//     parapets, hipped roofs, wall bulge;
//   - "far":   plain bevelled extrusion (cheap), so the 13.8k-building city
//     still renders at medium quality.
//
// buildBuildings() also returns axis-aligned collider boxes for the near set,
// which the Rapier physics layer turns into static cuboids.

import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { terrainHeight } from './terrain.js'

export const NEAR_RADIUS = 2600

// Stable per-building hash in [0, 1).
function hash01(i) {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453123
  return s - Math.floor(s)
}

// Build an extrudable Shape from a [x, z] footprint.
//
// NOTE the negated z: ExtrudeGeometry works in the XY plane and is then laid
// flat with rotateX(-PI/2), which maps shape-y to world -z. Feeding the raw z
// therefore mirrored every building across z = 0 — buildings ended up on the
// opposite side of the city from their OSM footprints (and away from the
// river). Negating here cancels that, so the world position is the real one.
function toShape(points) {
  const shape = new THREE.Shape()
  shape.moveTo(points[0][0], -points[0][1])
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], -points[i][1])
  shape.closePath()
  return shape
}

function centroid(points) {
  let cx = 0
  let cz = 0
  for (const [x, z] of points) {
    cx += x
    cz += z
  }
  return [cx / points.length, cz / points.length]
}

function bounds(points) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ }
}

// Shrink a footprint toward its centroid (used for setbacks).
function insetPoints(points, k) {
  const [cx, cz] = centroid(points)
  return points.map(([x, z]) => [cx + (x - cx) * k, cz + (z - cz) * k])
}

// Rewrite UVs by material group: roof caps are planar (x, z); walls project the
// facade along the dominant horizontal axis of the face normal so window grids
// never smear into stripes. `phase` offsets the wall UVs per building.
function rewriteUVs(geo, phase = 0, uvScale = 1) {
  const pos = geo.attributes.position
  const nrm = geo.attributes.normal
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
  for (const group of geo.groups) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (group.materialIndex === 0) {
        uv.setXY(i, x, z)
        continue
      }
      const ax = nrm ? Math.abs(nrm.getX(i)) : 1
      const az = nrm ? Math.abs(nrm.getZ(i)) : 0
      const u = ax > az ? z : x
      uv.setXY(i, u * uvScale + phase, y * uvScale)
    }
  }
  geo.setAttribute('uv', uv)
}

// Outward bulge on wall vertices: a few centimetres of sine wobble by height,
// plus a per-building offset, so walls are never perfectly planar.
function bulgeWalls(geo, cx, cz, amount, phase) {
  const pos = geo.attributes.position
  for (const group of geo.groups) {
    if (group.materialIndex === 0) continue
    for (let i = group.start; i < group.start + group.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      let dx = x - cx
      let dz = z - cz
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
      const wobble = amount * (0.5 + 0.5 * Math.sin(y * 0.42 + phase))
      pos.setX(i, x + dx * wobble)
      pos.setZ(i, z + dz * wobble)
    }
  }
  pos.needsUpdate = true
  geo.computeVertexNormals()
}

// Hipped roof: a fan of triangles from the footprint edges up to a ridge apex,
// collapsed toward the long axis so it reads as a real pitched roof.
function makeHipRoof(points, baseY, height, inset = 0.12) {
  const [cx, cz] = centroid(points)
  const shell = insetPoints(points, 1 - inset)
  const n = shell.length
  const apexY = baseY + height
  // Two ridge points (along the longest axis) give a proper ridge instead of a
  // single pyramid apex.
  const { minX, maxX, minZ, maxZ } = bounds(shell)
  const alongX = maxX - minX >= maxZ - minZ
  const ridge = alongX
    ? [
        [minX + (cx - minX) * 0.45, apexY, cz],
        [maxX - (cx - minX) * 0.45, apexY, cz],
      ]
    : [
        [cx, apexY, minZ + (cz - minZ) * 0.45],
        [cx, apexY, maxZ - (cz - minZ) * 0.45],
      ]

  const positions = []
  const uvs = []
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    uvs.push(a[0], a[2], b[0], b[2], c[0], c[2])
  }
  // Split the shell into the two halves nearest each ridge point and fan them.
  for (let i = 0; i < n; i++) {
    const p0 = shell[i]
    const p1 = shell[(i + 1) % n]
    const a = [p0[0], baseY - 0.05, p0[1]]
    const b = [p1[0], baseY - 0.05, p1[1]]
    // Choose the ridge point closest to this edge's midpoint.
    const mx = (p0[0] + p1[0]) / 2
    const mz = (p0[1] + p1[1]) / 2
    const r0 = ridge[0]
    const r1 = ridge[1]
    const ridgeNear =
      (mx - r0[0]) ** 2 + (mz - r0[2]) ** 2 <= (mx - r1[0]) ** 2 + (mz - r1[2]) ** 2 ? r0 : r1
    pushTri(a, b, ridgeNear)
  }
  // Close the gable ends between the two ridge points.
  pushTri(
    [ridge[0][0], apexY, ridge[0][2]],
    [ridge[1][0], apexY, ridge[1][2]],
    [cx, baseY - 0.05, cz]
  )

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.computeVertexNormals()
  geo.clearGroups()
  geo.addGroup(0, positions.length / 3, 0) // roof material
  return geo
}

// Parapet: a thin wall ring around the roof edge (shape with a hole).
function makeParapet(points, baseY, height) {
  const outer = insetPoints(points, 1.006)
  const inner = insetPoints(points, 0.972)
  const shape = toShape(outer)
  const hole = new THREE.Path()
  // Same z negation as toShape (see the note there).
  hole.moveTo(inner[0][0], -inner[0][1])
  for (let i = 1; i < inner.length; i++) hole.lineTo(inner[i][0], -inner[i][1])
  hole.closePath()
  shape.holes.push(hole)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 1,
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, baseY, 0)
  rewriteUVs(geo)
  return geo
}

/**
 * Build every part of one building.
 * @returns {THREE.BufferGeometry[]} parts, each with [roof(0), wall(1)] groups
 */
function buildParts(b, index, detailed) {
  const r = hash01(index * 1.7 + 13)
  const r2 = hash01(index * 3.1 + 71)
  const r3 = hash01(index * 5.3 + 29)
  const [cx, cz] = centroid(b.points)
  const baseY = terrainHeight(cx, cz) - 0.35 // bury the footprint slightly
  const H = b.renderHeight
  const phase = r * 37
  const uvScale = 0.94 + r2 * 0.14
  const parts = []

  const bevel = detailed
    ? { bevelEnabled: true, bevelThickness: 0.28 + r * 0.12, bevelSize: 0.24 + r * 0.12, bevelSegments: 2 }
    : { bevelEnabled: false }

  // Split tall buildings into a plinth + inset upper block (a real setback).
  const wantsSetback = detailed && H > 13 && r2 < 0.42
  const lowerH = wantsSetback ? H * (0.52 + r3 * 0.2) : H

  const main = new THREE.ExtrudeGeometry(toShape(b.points), { depth: lowerH, ...bevel, steps: 1 })
  main.rotateX(-Math.PI / 2)
  main.translate(0, baseY, 0)
  if (detailed) bulgeWalls(main, cx, cz, 0.05 + r3 * 0.07, phase)
  rewriteUVs(main, phase, uvScale)
  parts.push(main)

  let topY = baseY + lowerH
  if (wantsSetback) {
    const k = 0.78 + r3 * 0.14
    const upper = new THREE.ExtrudeGeometry(toShape(insetPoints(b.points, k)), {
      depth: H - lowerH,
      ...bevel,
      steps: 1,
    })
    upper.rotateX(-Math.PI / 2)
    upper.translate(0, topY, 0)
    if (detailed) bulgeWalls(upper, cx, cz, 0.04 + r * 0.05, phase + 11)
    rewriteUVs(upper, phase + 11, uvScale)
    parts.push(upper)
    topY = baseY + H
  }

  if (detailed) {
    // Roof treatment: parapet, hipped roof, or bare flat roof (tanks only).
    if (r < 0.34) {
      parts.push(makeParapet(b.points, topY - 0.2, 0.75 + r3 * 0.5))
    } else if (r > 0.72 && H > 6 && H < 26) {
      parts.push(makeHipRoof(b.points, topY, 1.4 + r2 * 2.2))
    }
  }

  return parts
}

// Merge parts, rebuilding the [roof, wall] groups on the merged geometry.
function mergeParts(parts) {
  if (!parts.length) return null
  const merged = mergeGeometries(parts, false)
  if (!merged) return null
  merged.clearGroups()
  let offset = 0
  for (const g of parts) {
    for (const grp of g.groups) {
      merged.addGroup(offset + grp.start, grp.count, grp.materialIndex)
    }
    offset += g.attributes.position.count
  }
  return merged
}

/**
 * Build merged geometry for a list of buildings, plus static collider boxes.
 *
 * @param {Array} buildings annotated buildings (with renderHeight, style)
 * @param {{origin:[number,number], nearRadius?:number}} opts
 * @returns {{byStyle: Object<string,THREE.BufferGeometry>, colliders: Array}}
 */
export function buildBuildings(buildings, opts = {}) {
  const origin = opts.origin || [0, 0]
  const nearRadius = opts.nearRadius ?? NEAR_RADIUS
  const buckets = {}
  const colliders = []
  let nearCount = 0
  let farCount = 0
  let nearVerts = 0
  let farVerts = 0

  buildings.forEach((b, i) => {
    const [cx, cz] = centroid(b.points)
    const near = Math.hypot(cx - origin[0], cz - origin[1]) < nearRadius
    const geo = mergeParts(buildParts(b, i, near))
    if (!geo) {
      if (typeof window !== 'undefined') window.__mergeFails = (window.__mergeFails || 0) + 1
      return
    }
    if (near) nearVerts += geo.attributes.position.count
    else farVerts += geo.attributes.position.count
    ;(buckets[b.style] ||= []).push(geo)
    if (near) nearCount++
    else farCount++

    // Static collider: an axis-aligned box around the footprint. Only the near
    // set gets physics geometry — a walkable district, not the whole 27 km map.
    if (near) {
      const { minX, maxX, minZ, maxZ } = bounds(b.points)
      const baseY = terrainHeight(cx, cz)
      colliders.push({
        x: (minX + maxX) / 2,
        y: baseY + (b.renderHeight - 0.35) / 2,
        z: (minZ + maxZ) / 2,
        hx: Math.max(1.2, (maxX - minX) / 2),
        hy: Math.max(1.5, (b.renderHeight - 0.35) / 2),
        hz: Math.max(1.2, (maxZ - minZ) / 2),
      })
    }
  })

  const byStyle = {}
  for (const [style, list] of Object.entries(buckets)) {
    // Rebuild the [roof, wall] groups across the whole style bucket: a plain
    // mergeGeometries(..., false) drops the groups and every face would fall
    // back to material slot 0 (roofs on the walls).
    byStyle[style] = mergeParts(list)
  }
  if (typeof window !== 'undefined') {
    const verts = Object.values(byStyle).reduce(
      (n, g) => n + (g ? g.attributes.position.count : 0),
      0
    )
    console.info(
      '[buildings]',
      buildings.length,
      'near',
      nearCount,
      'far',
      farCount,
      'styles',
      Object.keys(byStyle).length,
      'verts',
      verts,
      'colliders',
      colliders.length,
      'nearVerts',
      nearVerts,
      'farVerts',
      farVerts,
      'mergeFails',
      window.__mergeFails || 0
    )
  }
  return { byStyle, colliders, nearCount, farCount }
}
