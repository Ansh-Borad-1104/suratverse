// landuse.js — green areas (parks, gardens, open fields) for the Surat world.
//
// The preferred source is `data.layers.landuse`, produced by
// scripts/fetch-surat-osm.js from OSM `leisure=park|garden|nature_reserve` and
// `landuse=grass|meadow|farmland|forest|recreation_ground` polygons. The
// shipped surat.json was generated before those tags were queried, so this
// module falls back to *derived* green areas:
//
//   - a park polygon around the park landmarks (Sarthana Nature Park, Dutch
//     Garden) — the landmark coordinates themselves are real OSM data;
//   - open-field patches on a coarse grid wherever a 400 m cell contains no
//     buildings and no river, which is the same signal `landuse=farmland` /
//     `meadow` gives in OSM.
//
// Both fallbacks are flagged `approximate: true`; re-running the fetch script
// replaces them with exact OSM landuse polygons.

const CELL = 500
const FIELD_CHANCE = 0.3

function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A soft, irregular polygon approximating a park boundary.
function blob(cx, cz, radius, rand, verts = 16) {
  const pts = []
  for (let i = 0; i < verts; i++) {
    const a = (i / verts) * Math.PI * 2
    const r = radius * (0.72 + rand() * 0.5)
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r])
  }
  return pts
}

// Points of all water rings (river + lakes), used to keep fields off the water.
function waterPoints(data) {
  const pts = []
  const water = data.layers.water || {}
  for (const ring of water.polygons || []) for (const p of ring) pts.push(p)
  for (const line of water.lines || []) for (const p of line) pts.push(p)
  return pts
}

function nearAny(pts, x, z, r) {
  const r2 = r * r
  for (let i = 0; i < pts.length; i++) {
    const dx = pts[i][0] - x
    const dz = pts[i][1] - z
    if (dx * dx + dz * dz < r2) return true
  }
  return false
}

/**
 * Resolve the green areas for the world.
 *
 * @returns {{ parks: Array<{points:number[][], name?:string, approximate?:boolean}>,
 *             fields: Array<{points:number[][]}> }}
 */
export function resolveLanduse(data) {
  if (!data) return { parks: [], fields: [] }

  const osm = data.layers.landuse
  if (Array.isArray(osm) && osm.length > 0) {
    const parks = []
    const fields = []
    for (const area of osm) {
      const item = { points: area.points, name: area.name, approximate: false }
      if (area.kind === 'park') parks.push(item)
      else fields.push(item)
    }
    return { parks, fields }
  }

  // --- Fallback: derived green areas (see the header comment) ---
  const rand = mulberry32(5172)
  const parks = []
  const fields = []

  const parkLandmarks = (data.layers.landmarks || []).filter((l) =>
    /park|garden/i.test(l.name || '')
  )
  for (const lm of parkLandmarks) {
    const radius = /sarthana/i.test(lm.name) ? 420 : 190
    parks.push({
      points: blob(lm.x, lm.z, radius, rand, 18),
      name: lm.name,
      approximate: true,
    })
  }

  // Open fields: coarse grid cells with no buildings and no water nearby.
  const buildings = data.layers.buildings || []
  const occupied = new Set()
  for (const b of buildings) {
    const [x, z] = b.points[0]
    occupied.add(Math.floor(x / CELL) + ',' + Math.floor(z / CELL))
  }
  // Also mark the 8 neighbours so fields never sit right on a built-up edge.
  const watered = waterPoints(data)

  const xs = buildings.map((b) => b.points[0][0])
  const zs = buildings.map((b) => b.points[0][1])
  if (xs.length === 0) return { parks, fields }
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minZ = Math.min(...zs)
  const maxZ = Math.max(...zs)

  for (let gx = Math.floor(minX / CELL); gx <= Math.ceil(maxX / CELL); gx++) {
    for (let gz = Math.floor(minZ / CELL); gz <= Math.ceil(maxZ / CELL); gz++) {
      let built = false
      for (let i = -1; i <= 1 && !built; i++) {
        for (let j = -1; j <= 1 && !built; j++) {
          if (occupied.has(gx + i + ',' + (gz + j))) built = true
        }
      }
      if (built) continue
      const cx = gx * CELL + CELL / 2
      const cz = gz * CELL + CELL / 2
      if (nearAny(watered, cx, cz, 220)) continue
      const roll = rand()
      if (roll > FIELD_CHANCE) continue
      const radius = 90 + rand() * 80
      fields.push({ points: blob(cx, cz, radius, rand, 9), approximate: true, gx, gz })
    }
  }

  return { parks, fields }
}

export { mulberry32 }
