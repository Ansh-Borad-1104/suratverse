// terrain.js — gentle, shared terrain height field for the Surat world.
//
// The whole city used to sit on one flat 40 km plane. This module replaces it
// with a smooth, deterministic height field that every other layer samples:
//
//   - the ground mesh (displaced PlaneGeometry, meter UVs),
//   - building bases (so nothing floats or sinks),
//   - road ribbons, lane paint, parks and fields (they drape over the land),
//   - river banks (the outer bank edge meets the terrain instead of a fixed
//     drop), trees and grass,
//   - the Rapier heightfield collider used by the physics layer.
//
// Two scales of noise are combined: broad, slow undulation (~1.8 km
// wavelength) plus a fine ripple (~250 m), then the amplitude is faded down
// near the water so the river banks stay gentle and the shoreline reads as a
// smooth slope rather than a cliff.
//
// Everything is deterministic (hash noise, no Math.random), so the geometry,
// the collider and the placements always agree.

import * as THREE from 'three'

export const TERRAIN_SIZE = 40000

// Undulation amplitudes in metres.
const BROAD_AMP = 2.6
const FINE_AMP = 0.55
// Height the land settles to at the water's edge.
const SHORE_HEIGHT = 0.95
// Water surface height (must match RIVER_Y in SuratMap.jsx).
export const WATER_Y = 0.35

// ---------------------------------------------------------------------------
// Deterministic value noise
// ---------------------------------------------------------------------------

function hash2(x, y) {
  let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return h - Math.floor(h)
}

function smooth(t) {
  return t * t * (3 - 2 * t)
}

/** 2D value noise in [0, 1]. */
function vnoise(x, y) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = smooth(x - xi)
  const yf = smooth(y - yi)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)
  return a * (1 - xf) * (1 - yf) + b * xf * (1 - yf) + c * (1 - xf) * yf + d * xf * yf
}

/** Fractal value noise in [0, 1]. */
function fbm(x, y, octaves = 4) {
  let sum = 0
  let amp = 0.5
  let freq = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += vnoise(x * freq, y * freq) * amp
    norm += amp
    freq *= 2.03
    amp *= 0.5
  }
  return sum / norm
}

// ---------------------------------------------------------------------------
// Water proximity (so the land can flatten toward the river)
// ---------------------------------------------------------------------------

const RIVER_CELL = 400
// Depth of the carved river bed (below the water surface).
const BED_HEIGHT = -2.4
// Width of the bank slope from the water's edge up to the land.
const BANK_WIDTH = 14
let riverGrid = null
let sampleCount = 0

/**
 * Register the water centrelines (and their half widths) so the terrain can
 * carve a real river channel. Call once, as soon as surat.json is loaded and
 * before any geometry is built.
 *
 * @param {object} data             the loaded surat.json
 * @param {number[]} [halves]       half width per centreline, in metres
 */
export function initTerrain(data, halves) {
  const lines = data?.layers?.water?.lines || []
  sampleCount = 0
  riverGrid = new Map()
  lines.forEach((line, li) => {
    if (!line || line.length < 2) return
    const half = halves && halves[li] ? halves[li] : 28
    for (let i = 0; i < line.length; i += 2) {
      const [x, z] = line[i]
      sampleCount++
      const key = Math.floor(x / RIVER_CELL) + ',' + Math.floor(z / RIVER_CELL)
      if (!riverGrid.has(key)) riverGrid.set(key, [])
      riverGrid.get(key).push([x, z, half])
    }
  })
  return sampleCount
}

/** Nearest water centreline sample: { d, half } (distance and half width). */
export function nearestRiver(x, z) {
  if (!riverGrid) return { d: Infinity, half: 0 }
  const cx = Math.floor(x / RIVER_CELL)
  const cz = Math.floor(z / RIVER_CELL)
  let best = Infinity
  let half = 0
  // Two rings of 400 m cells (~800 m reach) is plenty: the fade is complete by
  // ~420 m, so anything further away behaves like open land.
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      const cell = riverGrid.get(cx + i + ',' + (cz + j))
      if (!cell) continue
      for (let k = 0; k < cell.length; k++) {
        const dx = cell[k][0] - x
        const dz = cell[k][1] - z
        const d = dx * dx + dz * dz
        if (d < best) {
          best = d
          half = cell[k][2]
        }
      }
    }
  }
  return { d: Math.sqrt(best), half }
}

/** Distance from (x, z) to the nearest river/canal centreline sample. */
export function riverDistance(x, z) {
  return nearestRiver(x, z).d
}

// ---------------------------------------------------------------------------
// Height field
// ---------------------------------------------------------------------------

/**
 * Terrain height in metres at world (x, z).
 *
 * The land is never lower than the water surface: the river channel itself is
 * cut by the bank strips in SuratMap.jsx, not by this field, which keeps the
 * shoreline continuous and prevents buildings from ending up underwater.
 */
export function terrainHeight(x, z) {
  const broad = fbm(x * 0.00055, z * 0.00055, 4) - 0.5
  const fine = fbm(x * 0.0042, z * 0.0042, 3) - 0.5
  const land = SHORE_HEIGHT + broad * BROAD_AMP + fine * FINE_AMP

  if (!riverGrid) return Math.max(WATER_Y + 0.18, land)

  const { d, half } = nearestRiver(x, z)
  // Inside the channel: a flat bed well below the water surface.
  if (d <= half) return BED_HEIGHT
  // Bank slope: rise from the bed to the land over BANK_WIDTH metres, which is
  // exactly the strip the river-bank mesh draws, so the shoreline is watertight.
  if (d < half + BANK_WIDTH) {
    const t = (d - half) / BANK_WIDTH
    const s = t * t * (3 - 2 * t)
    return BED_HEIGHT + (land - BED_HEIGHT) * s
  }
  // Beyond the bank: blend the broad undulation in over ~350 m so the river
  // valley itself stays smooth and walkable.
  const k = Math.min(1, (d - half - BANK_WIDTH) / 350)
  return SHORE_HEIGHT + (land - SHORE_HEIGHT) * (0.25 + 0.75 * k)
}

/** Surface normal of the height field, for draping props onto slopes. */
export function terrainNormal(x, z, out = new THREE.Vector3()) {
  const e = 6
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z)
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e)
  return out.set(-hx, 2 * e, -hz).normalize()
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/**
 * Displaced ground plane with metre UVs. `segments` controls detail: 96 for
 * low, 160 for medium, 256 for high. Each quad is ~150–400 m, which is plenty
 * for a height field whose shortest wavelength is ~250 m.
 */
export function makeTerrainGeometry(segments = 160) {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segments, segments)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    pos.setY(i, terrainHeight(x, z))
  }
  pos.needsUpdate = true
  geo.computeVertexNormals()
  // World-space UVs in metres (one texture tile = the repeat in materials.js).
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, pos.getX(i), pos.getZ(i))
  }
  uv.needsUpdate = true
  geo.computeBoundingSphere()
  return geo
}

/**
 * A coarse, indexed terrain patch for the physics collider (Rapier trimesh).
 * Rapier's heightfield collider panicked on this data (wasm "unreachable"), so
 * the collider is built as a trimesh from the same height field instead: it is
 * exact, orientation-safe and easy to reason about.
 */
export function makeTerrainColliderMesh(size = 9000, segments = 96) {
  const n = segments + 1
  const step = size / segments
  const half = size / 2
  const vertices = new Float32Array(n * n * 3)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = -half + c * step
      const z = -half + r * step
      const i = (r * n + c) * 3
      vertices[i] = x
      vertices[i + 1] = terrainHeight(x, z)
      vertices[i + 2] = z
    }
  }
  const indices = new Uint32Array(segments * segments * 6)
  let k = 0
  for (let r = 0; r < segments; r++) {
    for (let c = 0; c < segments; c++) {
      const a = r * n + c
      const b = r * n + c + 1
      const cc = (r + 1) * n + c
      const d = (r + 1) * n + c + 1
      indices[k++] = a
      indices[k++] = cc
      indices[k++] = b
      indices[k++] = b
      indices[k++] = cc
      indices[k++] = d
    }
  }
  return { vertices, indices }
}

/**
 * Sample the height field on a regular grid, for Rapier's HeightfieldCollider
 * (which wants rows * cols heights, centred on the collider position).
 */
export function makeHeightfield(segments = 128, size = 9000) {
  const n = segments + 1
  const heights = new Float32Array(n * n)
  const step = size / segments
  const half = size / 2
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      heights[r * n + c] = terrainHeight(-half + c * step, -half + r * step)
    }
  }
  return { heights, rows: n, cols: n, size }
}
