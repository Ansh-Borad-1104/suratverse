#!/usr/bin/env node
/**
 * fetch-surat-osm.js
 *
 * Downloads OpenStreetMap data for the city of Surat, India from the
 * Overpass API and converts it into a compact local-coordinate JSON file
 * at public/data/surat.json for the 3D map in src/world/SuratMap.jsx.
 *
 * Layers fetched:
 *   - Water:      Tapi River (centerline) + riverbank / water polygons
 *   - Bridges:    ways marked bridge=yes that cross the river
 *   - Roads:      motorway / trunk / primary / secondary / tertiary (+ links)
 *   - Buildings:  building footprints, height from `height` or
 *                 `building:levels` (default 10 m)
 *   - Landmarks:  Surat Castle, Dutch Garden, Sarthana Nature Park,
 *                 Dumas Beach, ISKCON Temple
 *
 * All lat/lon coordinates are converted to local meters centered on the
 * city center, geometry is simplified, and tiny buildings are dropped to
 * keep the output file size reasonable.
 *
 * Usage:
 *   node scripts/fetch-surat-osm.js
 *
 * Requires Node 18+ (uses the global fetch). No dependencies.
 *
 * A running log is written to public/data/fetch.log so the GitHub Actions
 * workflow can surface errors even when the run fails.
 */

import fs from 'node:fs'
import path from 'node:path'

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

// Bounding box around Surat: south, west, north, east.
const BBOX = { south: 21.10, west: 72.74, north: 21.27, east: 72.92 }

// City center used as the origin (0, 0) of the local meter coordinate system.
const CENTER = { lat: 21.1702, lon: 72.8311 }

// Approximate meters per degree of latitude / longitude at the center latitude.
const M_PER_DEG_LAT = 111_320
const M_PER_DEG_LON = 111_320 * Math.cos((CENTER.lat * Math.PI) / 180)

// Overpass endpoints, tried in order (fallback if the first is busy).
// Overpass endpoints, tried in order (fallback if the first is busy or
// rate-limiting). More mirrors means less load per instance.
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
]

// Output files (relative to the repo root).
const OUT_DIR = path.resolve(process.cwd(), 'public/data')
const OUT_FILE = path.join(OUT_DIR, 'surat.json')
const LOG_FILE = path.join(OUT_DIR, 'fetch.log')

// Filtering / simplification thresholds.
const MIN_BUILDING_AREA = 150 // m² — drop tiny buildings below this
const MIN_LANDUSE_AREA = 1200 // m² — drop tiny green patches below this
const MIN_WATER_AREA = 200 // m² — drop tiny water polygons
const BRIDGE_RIVER_PROXIMITY = 100 // m — bridge must be within this of the river

// Landmark definitions: canonical name, name regex to match in OSM, and an
// optional fallback [lat, lon] used when OSM has no matching feature.
const LANDMARKS = [
  { name: 'Surat Castle', match: /surat castle/i, fallback: null },
  { name: 'Dutch Garden', match: /dutch garden/i, fallback: null },
  { name: 'Sarthana Nature Park', match: /sarthana nature park/i, fallback: null },
  // Dumas Beach is not tagged in OSM for this area, so use an approximate
  // location (west coast, near Dumas village).
  { name: 'Dumas Beach', match: /dumas beach/i, fallback: [21.1148, 72.7547] },
  { name: 'ISKCON Temple', match: /iskcon|iskon temple/i, fallback: null },
]

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const logLines = []
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`
  logLines.push(line)
  console.log(line)
}

function flushLog() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(LOG_FILE, logLines.join('\n') + '\n')
}

// ---------------------------------------------------------------------------
// Geo helpers
// ---------------------------------------------------------------------------

/** Convert a lat/lon pair to local meters [x, z]. North becomes -z. */
function toLocal(lat, lon) {
  return [
    (lon - CENTER.lon) * M_PER_DEG_LON,
    -(lat - CENTER.lat) * M_PER_DEG_LAT,
  ]
}

/** Round to 1 decimal place (0.1 m) to keep the file compact. */
function r1(n) {
  return Math.round(n * 10) / 10
}

/**
 * Simplify a polyline / polygon using radial distance reduction: a point is
 * kept only if it is farther than `tol` meters from the previously kept
 * point. Simple, fast, and good enough here.
 *
 * Note: the last point is always kept so the outline (and closed polygons)
 * stay intact. This must keep at least 3 points for a polygon to remain a
 * valid (non-degenerate) shape.
 */
function simplify(points, tol) {
  if (points.length <= 2) return points.slice()
  const out = [points[0]]
  let prev = points[0]
  for (let i = 1; i < points.length - 1; i++) {
    if (Math.hypot(points[i][0] - prev[0], points[i][1] - prev[1]) > tol) {
      out.push(points[i])
      prev = points[i]
    }
  }
  out.push(points[points.length - 1])
  return out
}

/** Signed area of a 2D polygon (shoelace). Positive = counter-clockwise. */
function signedArea2D(pts) {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    a += x1 * y2 - x2 * y1
  }
  return a / 2
}

/** Ensure a 2D polygon is counter-clockwise (for correct extrusion normals). */
function ensureCCW(pts) {
  return signedArea2D(pts) < 0 ? pts.slice().reverse() : pts
}

/** Absolute area of an [x, z] polygon in m². */
function polygonArea(pts) {
  return Math.abs(signedArea2D(pts))
}

/** Distance from point p to segment a-b in 2D. */
function distToSegment(p, a, b) {
  const [px, pz] = p
  const [ax, az] = a
  const [bx, bz] = b
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  if (len2 === 0) return Math.hypot(px - ax, pz - az)
  let t = ((px - ax) * dx + (pz - az) * dz) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/** Clamp a number to a range. */
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n))
}

/** Parse a building height from OSM tags (height or building:levels). */
function parseHeight(tags) {
  if (tags.height) {
    const h = parseFloat(tags.height)
    if (!Number.isNaN(h) && h > 0) return clamp(h, 3, 150)
  }
  if (tags['building:levels']) {
    const l = parseFloat(tags['building:levels'])
    if (!Number.isNaN(l) && l > 0) return clamp(l * 3.2, 3, 150)
  }
  return 10 // default height in meters
}

// ---------------------------------------------------------------------------
// Overpass API
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Run a single Overpass QL query with retries and endpoint fallback.
 * Returns the parsed JSON response, or throws after all attempts fail.
 *
 * Notes on robustness:
 *   - The `Accept: application/json` header is required by some Overpass
 *     front-ends (overpass-api.de returns HTTP 406 without it).
 *   - A `User-Agent` header avoids requests being rejected by proxies.
 *   - On HTTP 429 (rate limited) we wait a long, exponentially growing
 *     time before retrying so the mirror's rate limit can reset.
 */
async function overpassQuery(query, label) {
  const attempts = 4
  let lastError = null
  let wasRateLimited = false
  for (let attempt = 1; attempt <= attempts; attempt++) {
    for (const url of OVERPASS_ENDPOINTS) {
      try {
        log(`  ${label}: POST ${url} (attempt ${attempt})`)
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': 'suratverse-osm-fetch/1.0',
          },
          body: 'data=' + encodeURIComponent(query),
        })
        if (!res.ok) {
          const body = await res.text().catch(() => '')
          throw new Error(`HTTP ${res.status} ${body.slice(0, 120)}`)
        }
        const json = await res.json()
        // Overpass can return an error object even with HTTP 200.
        if (json.remark) throw new Error(`Overpass remark: ${json.remark}`)
        const count = json.elements?.length ?? 0
        log(`  ${label}: OK, ${count} elements`)
        return json
      } catch (err) {
        lastError = err
        // Track rate limiting so we can back off longer.
        if (/429/.test(err.message)) wasRateLimited = true
        log(`  ${label}: failed (${err.message})`)
      }
    }
    // Back off before retrying. Use a long, growing wait — especially
    // important after a 429 so the mirror's rate limit can reset.
    if (attempt < attempts) {
      const wait = wasRateLimited
        ? Math.min(120, 20 * 2 ** (attempt - 1)) // 20s, 40s, 80s
        : 10 * 2 ** (attempt - 1) // 10s, 20s, 40s
      log(`  ${label}: backing off ${wait}s before retry`)
      await sleep(wait * 1000)
    }
  }
  throw new Error(`${label}: all attempts failed. Last error: ${lastError}`)
}

/** Build a bbox string for Overpass: (south,west,north,east). */
function bboxStr() {
  return `(${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east})`
}

// ---------------------------------------------------------------------------
// Layer queries
// ---------------------------------------------------------------------------

const QUERIES = {
  water: `[out:json][timeout:180];(
    way["natural"="water"]${bboxStr()};
    way["water"="river"]${bboxStr()};
    way["waterway"="riverbank"]${bboxStr()};
    way["waterway"="river"]${bboxStr()};
    relation["natural"="water"]${bboxStr()};
  );out geom;`,

  // Parks, gardens and open land: these drive the green areas in the world.
  landuse: `[out:json][timeout:180];(
    way["leisure"~"^(park|garden|nature_reserve|pitch|recreation_ground)$"]${bboxStr()};
    way["landuse"~"^(grass|meadow|farmland|forest|recreation_ground|village_green)$"]${bboxStr()};
    way["natural"~"^(wood|scrub|grassland|heath)$"]${bboxStr()};
    relation["leisure"="park"]${bboxStr()};
    relation["landuse"~"^(grass|meadow|farmland|forest)$"]${bboxStr()};
  );out geom;`,

  bridges: `[out:json][timeout:180];way["bridge"]${bboxStr()};out geom;`,

  roads: `[out:json][timeout:180];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|primary_link|secondary_link|tertiary_link)$"]${bboxStr()};out geom;`,

  // Buildings are fetched in a grid of sub-bboxes (see fetchBuildings) to
  // keep each Overpass response small and fast.
  landmarks: `[out:json][timeout:60];nwr["name"~"Surat Castle|Dutch Garden|Sarthana Nature Park|Dumas Beach|ISKCON|ISKON",i]${bboxStr()};out center;`,
}

/** Build a building query for an arbitrary bbox. */
function buildingsQueryFor(b) {
  return `[out:json][timeout:180];way["building"](${b.south},${b.west},${b.north},${b.east});out geom;`
}

/** Split the main bbox into an N x N grid of sub-bboxes. */
function buildGrid(n) {
  const cells = []
  const dLat = (BBOX.north - BBOX.south) / n
  const dLon = (BBOX.east - BBOX.west) / n
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      cells.push({
        south: BBOX.south + i * dLat,
        north: BBOX.south + (i + 1) * dLat,
        west: BBOX.west + j * dLon,
        east: BBOX.west + (j + 1) * dLon,
      })
    }
  }
  return cells
}

/**
 * Fetch all building ways by splitting the bbox into a grid of sub-bboxes.
 * Each cell is a smaller, faster Overpass query; results are merged. This
 * avoids a single oversized response for the full city.
 */
async function fetchBuildings() {
  const cells = buildGrid(3) // 3x3 grid
  const all = []
  for (let i = 0; i < cells.length; i++) {
    log(`  buildings cell ${i + 1}/${cells.length}...`)
    const res = await overpassQuery(buildingsQueryFor(cells[i]), `buildings[${i}]`)
    all.push(...res.elements)
  }
  log(`  buildings: ${all.length} raw elements across grid`)
  return all
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

/** Convert an Overpass element's geometry to local [x, z] points. */
function elementPoints(el) {
  return el.geometry.map((g) => toLocal(g.lat, g.lon))
}

/** Centroid of an element in local coordinates (for landmarks). */
function elementCenter(el) {
  if (el.type === 'node') return toLocal(el.lat, el.lon)
  if (el.center) return toLocal(el.center.lat, el.center.lon)
  const pts = elementPoints(el)
  let sx = 0
  let sz = 0
  for (const [x, z] of pts) {
    sx += x
    sz += z
  }
  return [sx / pts.length, sz / pts.length]
}

/** Process the water layer into polygons (closed) and lines (centerlines). */
function processWater(elements) {
  const polygons = []
  const lines = []
  for (const el of elements) {
    const raw = elementPoints(el)
    if (raw.length < 3) continue
    const tags = el.tags || {}
    const isRiverLine = tags.waterway === 'river'

    if (isRiverLine) {
      // River centerline -> render as a strip.
      lines.push(simplify(raw, 4).map(([x, z]) => [r1(x), r1(z)]))
      continue
    }

    // Water polygons (riverbank or natural=water). The shoelace area
    // implicitly closes the outline, so we don't require the way's first
    // and last nodes to be identical (many OSM water polygons are not
    // node-closed). Drop degenerate / tiny polygons.
    if (polygonArea(raw) < MIN_WATER_AREA) continue
    const simplified = simplify(raw, 4).map(([x, z]) => [r1(x), r1(z)])
    if (simplified.length >= 3) polygons.push(simplified)
  }
  return { polygons, lines }
}

/**
 * Process the landuse layer into park / field polygons.
 * Parks (leisure=park|garden|nature_reserve, natural=wood) are kept separate
 * from open land (grass, meadow, farmland, forest) so the renderer can treat
 * them differently.
 */
function processLanduse(elements) {
  const parks = []
  const fields = []
  for (const el of elements) {
    const raw = elementPoints(el)
    if (raw.length < 3) continue
    if (polygonArea(raw) < MIN_LANDUSE_AREA) continue
    const tags = el.tags || {}
    const kind = tags.leisure || tags.natural === 'wood' ? 'park' : 'field'
    const simplified = simplify(raw, 5).map(([x, z]) => [r1(x), r1(z)])
    if (simplified.length < 3) continue
    const area = { points: simplified, kind }
    if (tags.name) area.name = tags.name
    ;(kind === 'park' ? parks : fields).push(area)
  }
  return parks.concat(fields)
}

/** Process the bridges layer, keeping only bridges near the river. */
function processBridges(elements, riverLines) {
  const bridges = []
  for (const el of elements) {
    const raw = elementPoints(el)
    if (raw.length < 2) continue

    // Filter to bridges that cross the river. If we have no river
    // centerline data, keep all bridges as a fallback.
    let nearRiver = riverLines.length === 0
    if (!nearRiver) {
      for (const [x, z] of raw) {
        for (const line of riverLines) {
          for (let i = 0; i < line.length - 1; i++) {
            if (
              distToSegment([x, z], line[i], line[i + 1]) <
              BRIDGE_RIVER_PROXIMITY
            ) {
              nearRiver = true
              break
            }
          }
          if (nearRiver) break
        }
        if (nearRiver) break
      }
    }
    if (!nearRiver) continue

    bridges.push(simplify(raw, 3).map(([x, z]) => [r1(x), r1(z)]))
  }
  return bridges
}

/** Process the roads layer into class-tagged polylines. */
function processRoads(elements) {
  const roads = []
  for (const el of elements) {
    const raw = elementPoints(el)
    if (raw.length < 2) continue
    const cls = el.tags?.highway || 'tertiary'
    const simplified = simplify(raw, 2.5).map(([x, z]) => [r1(x), r1(z)])
    if (simplified.length >= 2) roads.push({ class: cls, points: simplified })
  }
  return roads
}

/** Process the buildings layer into extruded footprints. */
function processBuildings(elements) {
  const buildings = []
  let tooFew = 0
  let tooSmall = 0
  for (const el of elements) {
    const raw = elementPoints(el)
    if (raw.length < 3) {
      tooFew++
      continue
    }
    // The shoelace area implicitly closes the outline, so we do NOT require
    // the way's first and last nodes to be identical. Many OSM building
    // ways are not node-closed but still form a valid footprint.
    // Drop tiny buildings.
    if (polygonArea(raw) < MIN_BUILDING_AREA) {
      tooSmall++
      continue
    }

    const height = r1(parseHeight(el.tags || {}))
    // Simplify, then ensure counter-clockwise winding for clean extrusion.
    const simplified = simplify(raw, 1.5).map(([x, z]) => [r1(x), r1(z)])
    const ccw = ensureCCW(simplified)
    if (ccw.length >= 3) buildings.push({ points: ccw, height })
  }
  log(
    `  buildings: ${elements.length} total, ${tooFew} too few points, ` +
      `${tooSmall} too small, ${buildings.length} kept`
  )
  return buildings
}

/** Match the requested landmarks against OSM elements (with fallbacks). */
function processLandmarks(elements) {
  const results = []
  for (const lm of LANDMARKS) {
    // Find the best OSM element whose name matches the landmark regex.
    let found = null
    for (const el of elements) {
      const name = el.tags?.name
      if (name && lm.match.test(name)) {
        found = el
        break
      }
    }
    if (found) {
      const [x, z] = elementCenter(found)
      results.push({ name: lm.name, x: r1(x), z: r1(z), approximate: false })
    } else if (lm.fallback) {
      // Not present in OSM — use the approximate location.
      const [x, z] = toLocal(lm.fallback[0], lm.fallback[1])
      results.push({ name: lm.name, x: r1(x), z: r1(z), approximate: true })
    }
  }
  return results
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  log('Fetching OpenStreetMap data for Surat...')
  log(`  BBox: (${BBOX.south}, ${BBOX.west}, ${BBOX.north}, ${BBOX.east})`)
  log(`  Center: (${CENTER.lat}, ${CENTER.lon})`)

  // Fetch layers sequentially with a short pause between them to be polite
  // to the Overpass API and avoid rate limits.
  log('Fetching water layer...')
  const waterRes = await overpassQuery(QUERIES.water, 'water')

  log('Fetching bridges layer...')
  const bridgesRes = await overpassQuery(QUERIES.bridges, 'bridges')

  log('Fetching roads layer...')
  const roadsRes = await overpassQuery(QUERIES.roads, 'roads')

  log('Fetching buildings layer (grid)...')
  const buildingsElements = await fetchBuildings()

  log('Fetching landuse layer...')
  const landuseRes = await overpassQuery(QUERIES.landuse, 'landuse')

  log('Fetching landmarks layer...')
  const landmarksRes = await overpassQuery(QUERIES.landmarks, 'landmarks')

  const water = processWater(waterRes.elements)
  const bridges = processBridges(bridgesRes.elements, water.lines)
  const roads = processRoads(roadsRes.elements)
  const buildings = processBuildings(buildingsElements)
  const landuse = processLanduse(landuseRes.elements)
  const landmarks = processLandmarks(landmarksRes.elements)

  // Note: the output is intentionally deterministic (no timestamp) so that
  // re-running this script produces byte-identical output. This lets the
  // "Fetch Surat OSM Data" Actions workflow commit the result without
  // creating a loop (a re-run with no changes commits nothing).
  const output = {
    source: 'OpenStreetMap (ODbL) via Overpass API',
    center: { lat: CENTER.lat, lon: CENTER.lon },
    bbox: BBOX,
    layers: {
      water: water,
      bridges: bridges,
      roads: roads,
      buildings: buildings,
      landuse: landuse,
      landmarks: landmarks,
    },
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(OUT_FILE, JSON.stringify(output))

  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1)
  log('\nDone. Map data written to ' + OUT_FILE)
  log(`  File size: ${kb} KB`)
  log(`  Water polygons: ${water.polygons.length}`)
  log(`  Water lines (river centerlines): ${water.lines.length}`)
  log(`  Bridges over river: ${bridges.length}`)
  log(`  Roads: ${roads.length}`)
  log(`  Buildings: ${buildings.length}`)
  log(`  Landuse areas: ${landuse.length} (parks + open land)`)
  log(`  Landmarks: ${landmarks.length}`)
}

main()
  .then(() => flushLog())
  .catch((err) => {
    log('FAILED: ' + (err?.stack || err))
    flushLog()
    process.exit(1)
  })
