// roadnet.js — a small, reusable road network for gameplay.
//
// The map data ships every OSM road as a polyline of local-metre points
// (`data.layers.roads`: {class, points:[[x,z],...]}). Gameplay needs three
// things out of that raw soup, and this module derives all three once:
//
//   - `lanes`       continuous drivable paths (cumulative length + sampling),
//                   used by AI traffic and police patrols to drive on roads;
//   - `nearest()`   the closest road segment to a point (distance, tangent and
//                   width), used for the "driving on the wrong side" rule and
//                   for placing cars in the correct lane;
//   - `intersections` clustered crossing points of major roads, used to place
//                   the traffic signals.
//
// Everything is grid-accelerated: segment lookups never scan the whole city.
// The network is built once around the play area and cached.

// Road widths in metres, matching ROAD_STYLE in SuratMap.jsx.
export const ROAD_WIDTH = {
  trunk: 26,
  primary: 18,
  secondary: 13,
  tertiary: 10,
  primary_link: 12,
  secondary_link: 9,
  tertiary_link: 8,
  default: 10,
}

const MAJOR = /trunk|primary|secondary/

export function roadWidth(cls) {
  return ROAD_WIDTH[cls] || ROAD_WIDTH.default
}

const CELL = 140

function cellKey(cx, cz) {
  return cx + ',' + cz
}

function segmentLength(ax, az, bx, bz) {
  return Math.hypot(bx - ax, bz - az)
}

let cache = null

/**
 * Build (and cache) the road network around a play area.
 *
 * @param {Array} roads      data.layers.roads
 * @param {{x:number,z:number}} origin  centre of the play area
 * @param {number} radius    how far from the origin roads are kept, metres
 */
export function buildRoadNet(roads, origin, radius = 2600) {
  if (cache) return cache

  const near = []
  for (const road of roads) {
    const pts = road.points
    if (!pts || pts.length < 2) continue
    let inside = false
    for (const [x, z] of pts) {
      if (Math.hypot(x - origin.x, z - origin.z) <= radius) {
        inside = true
        break
      }
    }
    if (!inside) continue
    near.push({ cls: road.class, pts })
  }

  // --- segments + spatial grid ---------------------------------------------
  const segments = []
  const grid = new Map()
  const pushToGrid = (x, z, idx) => {
    const key = cellKey(Math.floor(x / CELL), Math.floor(z / CELL))
    let list = grid.get(key)
    if (!list) grid.set(key, (list = []))
    list.push(idx)
  }

  for (let r = 0; r < near.length; r++) {
    const { pts, cls } = near[r]
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const len = segmentLength(ax, az, bx, bz)
      if (len < 2) continue
      const idx = segments.length
      segments.push({ ax, az, bx, bz, len, cls, road: r, major: MAJOR.test(cls || '') })
      // A segment can straddle several cells; stamp every cell it touches.
      const steps = Math.max(1, Math.ceil(len / CELL))
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        pushToGrid(ax + (bx - ax) * t, az + (bz - az) * t, idx)
      }
    }
  }

  // --- intersections of major roads ----------------------------------------
  const crossingPoints = []
  const seen = new Set()
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i]
    if (!a.major) continue
    const cx = Math.floor((a.ax + a.bx) / 2 / CELL)
    const cz = Math.floor((a.az + a.bz) / 2 / CELL)
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = grid.get(cellKey(cx + ox, cz + oz))
        if (!list) continue
        for (const j of list) {
          if (j <= i) continue
          const b = segments[j]
          if (!b.major || b.road === a.road) continue
          const key = i + ':' + j
          if (seen.has(key)) continue
          seen.add(key)
          const hit = segIntersect(a, b)
          if (hit) crossingPoints.push(hit)
        }
      }
    }
  }

  // Cluster crossings that belong to the same junction.
  const intersections = []
  for (const p of crossingPoints) {
    let cluster = null
    for (const c of intersections) {
      if (Math.hypot(c.x - p.x, c.z - p.z) < 45) {
        cluster = c
        break
      }
    }
    if (cluster) {
      cluster.x = (cluster.x * cluster.n + p.x) / (cluster.n + 1)
      cluster.z = (cluster.z * cluster.n + p.z) / (cluster.n + 1)
      cluster.n += 1
    } else {
      intersections.push({ x: p.x, z: p.z, n: 1 })
    }
  }
  intersections.sort((a, b) => b.n - a.n)

  // --- drivable lanes -------------------------------------------------------
  const lanes = []
  for (const { pts, cls } of near) {
    if (!MAJOR.test(cls || '')) continue
    // Split long polylines into chunks so traffic can loop them.
    let current = [pts[0]]
    let acc = 0
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const d = segmentLength(ax, az, bx, bz)
      acc += d
      current.push(pts[i])
      if (acc > 420) {
        if (current.length > 2) lanes.push(makeLane(current, cls))
        current = [pts[i]]
        acc = 0
      }
    }
    if (current.length > 2) lanes.push(makeLane(current, cls))
  }

  cache = { near, segments, grid, intersections, lanes, origin, radius }
  return cache
}

function makeLane(points, cls) {
  const pts = []
  let total = 0
  for (let i = 0; i < points.length; i++) {
    if (i > 0) {
      total += Math.hypot(
        points[i][0] - points[i - 1][0],
        points[i][1] - points[i - 1][1]
      )
    }
    pts.push({ x: points[i][0], z: points[i][1], s: total })
  }
  return { pts, length: total, cls }
}

function segIntersect(a, b) {
  const r1 = a.bx - a.ax
  const r2 = a.bz - a.az
  const s1 = b.bx - b.ax
  const s2 = b.bz - b.az
  const denom = r1 * s2 - r2 * s1
  if (Math.abs(denom) < 1e-6) return null
  const t = ((b.ax - a.ax) * s2 - (b.az - a.az) * s1) / denom
  const u = ((b.ax - a.ax) * r2 - (b.az - a.az) * r1) / denom
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return { x: a.ax + r1 * t, z: a.az + r2 * t }
}

/** Nearest major-road segment to a point, with its tangent and width. */
export function nearestRoad(x, z, maxDist = 70) {
  if (!cache) return null
  const cx = Math.floor(x / CELL)
  const cz = Math.floor(z / CELL)
  let best = null
  let bestDist = Infinity
  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      const list = cache.grid.get(cellKey(cx + ox, cz + oz))
      if (!list) continue
      for (const idx of list) {
        const s = cache.segments[idx]
        const dx = s.bx - s.ax
        const dz = s.bz - s.az
        const len2 = dx * dx + dz * dz || 1
        let t = ((x - s.ax) * dx + (z - s.az) * dz) / len2
        t = Math.max(0, Math.min(1, t))
        const px = s.ax + dx * t
        const pz = s.az + dz * t
        const d = Math.hypot(x - px, z - pz)
        if (d < bestDist) {
          bestDist = d
          best = {
            dist: d,
            x: px,
            z: pz,
            tx: dx / Math.sqrt(len2),
            tz: dz / Math.sqrt(len2),
            width: roadWidth(s.cls),
            cls: s.cls,
            major: s.major,
          }
        }
      }
    }
  }
  return best && bestDist <= maxDist ? best : null
}

/** Sample a lane at distance `s` along it (clamped). */
export function sampleLane(lane, s, out = { x: 0, z: 0, tx: 0, tz: 0 }) {
  const pts = lane.pts
  const d = Math.max(0, Math.min(lane.length, s))
  let lo = 0
  let hi = pts.length - 1
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (pts[mid].s <= d) lo = mid
    else hi = mid
  }
  const a = pts[lo]
  const b = pts[hi]
  const span = b.s - a.s || 1
  const t = (d - a.s) / span
  out.x = a.x + (b.x - a.x) * t
  out.z = a.z + (b.z - a.z) * t
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
  out.tx = (b.x - a.x) / len
  out.tz = (b.z - a.z) / len
  return out
}

/** Pick the lane whose nearest point is closest to (x, z). */
export function nearestLane(x, z) {
  if (!cache) return null
  let best = null
  let bestDist = Infinity
  for (const lane of cache.lanes) {
    // Sample coarsely; lanes are at most ~420 m long.
    const step = 40
    for (let s = 0; s <= lane.length; s += step) {
      const p = sampleLane(lane, s)
      const d = Math.hypot(p.x - x, p.z - z)
      if (d < bestDist) {
        bestDist = d
        best = { lane, s, dist: d }
      }
    }
  }
  return best
}

export function roadNetStats() {
  if (!cache) return { segments: 0, intersections: 0, lanes: 0 }
  return {
    segments: cache.segments.length,
    intersections: cache.intersections.length,
    lanes: cache.lanes.length,
  }
}
