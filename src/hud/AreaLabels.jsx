// AreaLabels.jsx — district and landmark names floating over the 3D city.
//
// The labels are DOM (not sprites) so they stay crisp at any distance and use
// the system font stack with a soft shadow, exactly like the rest of the HUD.
// Each frame the world anchor is projected through the render camera and the
// element is moved with a transform — no React re-render happens per frame.
//
// Behaviour
//   - fade *in* as the camera comes within ~1.6 km of the area, and back *out*
//     between 2.4 km and 3.2 km, so the skyline is never covered in text;
//   - labels behind the camera or off-screen are hidden;
//   - the nearest labels are placed first and any label that would overlap one
//     already placed is dropped for that frame, so text never stacks.
//
// Districts come from the known lat/lon of each neighbourhood projected with
// the same formula the map data was built with (scripts/fetch-surat-osm.js);
// landmarks come straight out of the OSM data (`layers.landmarks`).

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../store/settings.js'
import { loadCityData } from '../game/worldData.js'
import { terrainHeight } from '../world/terrain.js'
import { cameraRuntime } from '../store/game.js'

// Centre of the local metre grid the OSM data uses.
const CENTER = { lat: 21.1702, lon: 72.8311 }
const M_PER_DEG_LAT = 111320
const M_PER_DEG_LON = 111320 * Math.cos((CENTER.lat * Math.PI) / 180)

function toLocal(lat, lon) {
  return [(lon - CENTER.lon) * M_PER_DEG_LON, -(lat - CENTER.lat) * M_PER_DEG_LAT]
}

// The districts the brief asks for, with their real coordinates.
const DISTRICTS = [
  { name: 'Old City', lat: 21.1959, lon: 72.828, kind: 'district' },
  { name: 'Athwa', lat: 21.1876, lon: 72.8181, kind: 'district' },
  { name: 'Adajan', lat: 21.211, lon: 72.789, kind: 'district' },
  { name: 'Vesu', lat: 21.142, lon: 72.769, kind: 'district' },
  { name: 'Piplod', lat: 21.156, lon: 72.783, kind: 'district' },
]

const NEAR_FULL = 1600 // fully visible from here in
const NEAR_OUT = 2400 // start fading out
const FAR_OUT = 3200 // fully hidden

function shadow() {
  return '0 1px 2px rgba(0,0,0,0.85), 0 0 8px rgba(0,0,0,0.55)'
}

export default function AreaLabels() {
  const enabled = useSettings((s) => s.labelsEnabled)
  const [labels, setLabels] = useState([])
  const refs = useRef([])
  const sizes = useRef([])

  // --- build the label list ------------------------------------------------
  useEffect(() => {
    let alive = true
    loadCityData().then((data) => {
      if (!alive) return
      const out = DISTRICTS.map((d) => {
        const [x, z] = toLocal(d.lat, d.lon)
        return { name: d.name, kind: d.kind, x, z }
      })
      for (const lm of data?.layers?.landmarks || []) {
        out.push({
          name: lm.name,
          kind: 'landmark',
          x: lm.x,
          z: lm.z,
        })
      }
      for (const l of out) l.y = terrainHeight(l.x, l.z) + 18
      console.info('[labels]', out.length, 'area labels')
      setLabels(out)
    })
    return () => {
      alive = false
    }
  }, [])

  // Measure each label once so the overlap test does not force layout.
  useEffect(() => {
    sizes.current = refs.current.map((el) => (el ? { w: el.offsetWidth, h: el.offsetHeight } : { w: 0, h: 0 }))
  }, [labels])

  // --- per-frame projection ------------------------------------------------
  useEffect(() => {
    if (!enabled || !labels.length) return
    let raf = 0
    const v = { x: 0, y: 0, z: 0 }
    const placed = []

    const loop = () => {
      raf = requestAnimationFrame(loop)
      const camera = cameraRuntime.camera
      if (!camera) return
      const w = window.innerWidth
      const h = window.innerHeight
      placed.length = 0

      // Nearest first so the closest area always wins a collision.
      const order = labels
        .map((l, i) => ({ i, d: camera.position.distanceTo({ x: l.x, y: l.y, z: l.z }) }))
        .sort((a, b) => a.d - b.d)

      for (const { i, d } of order) {
        const el = refs.current[i]
        if (!el) continue
        const label = labels[i]

        // Distance fade: in when close, out when far.
        let alpha = 1
        if (d > NEAR_OUT) alpha = Math.max(0, 1 - (d - NEAR_OUT) / (FAR_OUT - NEAR_OUT))
        else if (d > NEAR_FULL) alpha = 1
        if (alpha <= 0.01) {
          el.style.opacity = '0'
          el.style.visibility = 'hidden'
          continue
        }

        v.x = label.x
        v.y = label.y
        v.z = label.z
        const p = project(v, camera, w, h)
        if (!p) {
          el.style.opacity = '0'
          el.style.visibility = 'hidden'
          continue
        }

        const size = sizes.current[i] || { w: 90, h: 18 }
        const box = { x: p.x - size.w / 2, y: p.y - size.h / 2, w: size.w, h: size.h }
        let overlaps = false
        for (const b of placed) {
          if (
            box.x < b.x + b.w + 6 &&
            box.x + box.w + 6 > b.x &&
            box.y < b.y + b.h + 4 &&
            box.y + box.h + 4 > b.y
          ) {
            overlaps = true
            break
          }
        }
        if (overlaps) {
          el.style.opacity = '0'
          el.style.visibility = 'hidden'
          continue
        }
        placed.push(box)
        el.style.visibility = 'visible'
        el.style.opacity = String(alpha)
        el.style.transform = `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)`
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [enabled, labels])

  const toggled = enabled && labels.length > 0
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        display: toggled ? 'block' : 'none',
      }}
    >
      {labels.map((l, i) => (
        <div
          key={l.name}
          ref={(el) => {
            refs.current[i] = el
          }}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            transform: 'translate(-50%,-50%)',
            visibility: 'hidden',
            opacity: 0,
            whiteSpace: 'nowrap',
            fontFamily:
              'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
            fontSize: l.kind === 'district' ? 12 : 13,
            fontWeight: l.kind === 'district' ? 600 : 700,
            letterSpacing: l.kind === 'district' ? '0.14em' : '0.02em',
            textTransform: l.kind === 'district' ? 'uppercase' : 'none',
            color: l.kind === 'district' ? 'rgba(255,255,255,0.82)' : '#ffffff',
            textShadow: shadow(),
            transition: 'opacity 120ms linear',
            willChange: 'transform, opacity',
          }}
        >
          {l.name}
        </div>
      ))}
    </div>
  )
}

// Project a world point to screen pixels; null when behind the camera.
function project(v, camera, w, h) {
  const x = v.x
  const y = v.y
  const z = v.z
  // Inline perspective projection (avoids allocating a Vector3 per label).
  const m = camera.matrixWorldInverse.elements
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12]
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13]
  const cz = m[2] * x + m[6] * y + m[10] * z + m[14]
  if (cz > -1) return null // behind the camera
  const p = camera.projectionMatrix.elements
  const px = p[0] * cx + p[4] * cy + p[8] * cz + p[12]
  const py = p[1] * cx + p[5] * cy + p[9] * cz + p[13]
  const pw = p[3] * cx + p[7] * cy + p[11] * cz + p[15]
  if (pw <= 0) return null
  const sx = (px / pw) * 0.5 + 0.5
  const sy = -(py / pw) * 0.5 + 0.5
  if (sx < -0.15 || sx > 1.15 || sy < -0.15 || sy > 1.15) return null
  return { x: sx * w, y: sy * h }
}
