#!/usr/bin/env node
/**
 * make-textures.js
 *
 * Generates the procedural PBR texture set used by the realistic Surat
 * world and writes it as PNG files under public/textures/.
 *
 * Why procedural? The sandbox cannot download binary assets from texture
 * sites, so every texture is generated locally from seeded value-noise.
 * The output is therefore 100% CC0 by construction — there is no third-party
 * content and no license obligation. Each material ships the maps it needs:
 * albedo (color), normal, roughness, and AO, plus a window grid for building
 * facades. Textures are tileable.
 *
 * The PNG encoder is written in pure Node (zlib is built-in), so this script
 * has no dependencies. Resolution defaults to 512; pass --res 1024 to
 * generate a higher-detail set.
 *
 * Usage:
 *   node scripts/make-textures.js            # 512px
 *   node scripts/make-textures.js --res 1024 # 1024px
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------
const OUT_DIR = path.resolve(process.cwd(), 'public/textures')
// High-resolution albedo pass: only the six colour maps that carry the most
// visible detail are written to public/textures/2k, the rest stay 1K.
const HI_DIR = path.resolve(process.cwd(), 'public/textures/2k')
const HI_MAPS = ['asphalt', 'concrete', 'earth', 'brick', 'plaster', 'roof']
const HI = process.argv.includes('--hi')
const outDir = HI ? HI_DIR : OUT_DIR
const RES = (() => {
  const i = process.argv.indexOf('--res')
  if (i >= 0) return parseInt(process.argv[i + 1], 10)
  return HI ? 2048 : 1024
})()

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32) so re-runs are byte-identical.
// ---------------------------------------------------------------------------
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
const rng = mulberry32(20270101)

// ---------------------------------------------------------------------------
// Value noise + fbm (2D). Tileable by sampling with modulo.
// ---------------------------------------------------------------------------
function hash2(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + seed) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function vnoise2(x, y, seed) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi, seed)
  const b = hash2(xi + 1, yi, seed)
  const c = hash2(xi, yi + 1, seed)
  const d = hash2(xi + 1, yi + 1, seed)
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v
}

function fbm2(x, y, seed, octaves = 5) {
  let val = 0
  let amp = 0.5
  let freq = 1
  for (let i = 0; i < octaves; i++) {
    val += amp * vnoise2(x * freq, y * freq, seed + i * 17)
    freq *= 2
    amp *= 0.5
  }
  return val
}

// Tile a coordinate so patterns wrap seamlessly.
function wrap(v, size) {
  return ((v % size) + size) % size
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (RGB / RGBA, 8-bit).
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

/**
 * Write a PNG. `rgba` is a Uint8Array of width*height*4.
 * If every alpha is 255 the image is saved as RGB (smaller).
 */
function savePNG(file, width, height, rgba) {
  let allOpaque = true
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      allOpaque = false
      break
    }
  }
  const colorType = allOpaque ? 2 : 6 // 2 = RGB, 6 = RGBA
  const stride = width * (allOpaque ? 3 : 4)
  // Zero-copy Buffer view over the RGBA Uint8Array.
  const buf = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter type 0 (None)
    if (allOpaque) {
      for (let x = 0; x < width; x++) {
        const s = (y * width + x) * 4
        const d = y * (stride + 1) + 1 + x * 3
        raw[d] = buf[s]
        raw[d + 1] = buf[s + 1]
        raw[d + 2] = buf[s + 2]
      }
    } else {
      buf.copy(raw, y * (stride + 1) + 1, y * width * 4, (y + 1) * width * 4)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = colorType
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const png = Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, file), png)
  return allOpaque ? 'RGB' : 'RGBA'
}

// Helper: allocate an RGBA buffer.
function newImage(w, h) {
  return new Uint8Array(w * h * 4)
}

// Set a pixel (clamps).
function setPx(img, w, x, y, r, g, b, a = 255) {
  const i = ((wrap(y, h_global) * w) + wrap(x, w)) * 4
  img[i] = r & 255
  img[i + 1] = g & 255
  img[i + 2] = b & 255
  img[i + 3] = a & 255
}

let h_global = RES

// ---------------------------------------------------------------------------
// Height -> normal map. Given a height function h(x,y) in [0,1], produce an
// RGB normal map (tangent space, +Y up).
// ---------------------------------------------------------------------------
function normalMapFromHeight(w, h, heightFn, strength = 2.0) {
  const img = newImage(w, h)
  const at = (x, y) => heightFn(wrap(x, w), wrap(y, h))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const hl = at(x - 1, y)
      const hr = at(x + 1, y)
      const hd = at(x, y - 1)
      const hu = at(x, y + 1)
      const nx = (hl - hr) * strength
      const nz = (hd - hu) * strength
      const len = Math.sqrt(nx * nx + 1 + nz * nz)
      const i = (y * w + x) * 4
      img[i] = Math.floor((nx / len * 0.5 + 0.5) * 255)
      img[i + 1] = Math.floor((1 / len * 0.5 + 0.5) * 255)
      img[i + 2] = Math.floor((nz / len * 0.5 + 0.5) * 255)
      img[i + 3] = 255
    }
  }
  return img
}

// Convert a grayscale function to an RGBA image (single channel, replicated).
function grayImage(w, h, f) {
  const img = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.max(0, Math.min(255, Math.floor(f(x, y) * 255)))
      const i = (y * w + x) * 4
      img[i] = img[i + 1] = img[i + 2] = v
      img[i + 3] = 255
    }
  }
  return img
}

// ---------------------------------------------------------------------------
// Material texture generators
// ---------------------------------------------------------------------------

// Weathering helpers -------------------------------------------------------
//
// Real surfaces are never clean. These add the three kinds of imperfection
// that read at a distance: vertical grime streaks (rain washing dirt down a
// wall), blotchy damp/stain patches, and fine dust. Each is driven by the same
// seeded noise as the rest of the texture so it tiles and stays deterministic.

/** Multiply a colour buffer by rain streaks running down the wall. */
function addStreaks(color, { seed = 900, strength = 0.18, scale = 0.02 } = {}) {
  const w = RES
  const h = RES
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Vertical bands: noise in x only, slowly varying along y.
      const band = fbm2(x * scale, y * 0.004, seed, 3)
      const streak = Math.max(0, band - 0.55) * 2.2
      const k = 1 - streak * strength
      const i = (y * w + x) * 4
      color[i] *= k
      color[i + 1] *= k
      color[i + 2] *= k
    }
  }
  return color
}

/** Darken blotchy damp patches / stains. */
function addStains(color, { seed = 950, strength = 0.22, scale = 0.012, threshold = 0.5 } = {}) {
  const w = RES
  const h = RES
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * scale, y * scale, seed, 4)
      const stain = Math.max(0, n - threshold) * 2
      const k = 1 - stain * strength
      const i = (y * w + x) * 4
      color[i] *= k
      color[i + 1] *= k
      color[i + 2] *= k * 0.98
    }
  }
  return color
}

/** Dust: lighten everything slightly with a soft noise, plus fine grain. */
function addDust(color, { seed = 970, strength = 0.1, scale = 0.03 } = {}) {
  const w = RES
  const h = RES
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * scale, y * scale, seed, 3)
      const grain = vnoise2(x * 0.7, y * 0.7, seed + 3)
      const add = (n * 0.7 + grain * 0.3) * strength * 255
      const i = (y * w + x) * 4
      color[i] = Math.min(255, color[i] + add * 0.9)
      color[i + 1] = Math.min(255, color[i + 1] + add * 0.85)
      color[i + 2] = Math.min(255, color[i + 2] + add * 0.7)
    }
  }
  return color
}

function genAsphalt() {
  const w = RES, h = RES
  // Albedo: dark gray with fine aggregate noise + subtle lighter specks.
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.05, y * 0.05, 11, 5)
      const speck = vnoise2(x * 0.3, y * 0.3, 77) > 0.97 ? 0.15 : 0
      // Faded, sun-bleached patches.
      const patch = fbm2(x * 0.008, y * 0.008, 13, 3)
      let v = 40 + n * 30 + speck * 60 + (patch - 0.5) * 26
      // Cracks: thin dark lines where a ridge of noise crosses zero.
      const crackField = fbm2(x * 0.013, y * 0.013, 17, 4)
      if (Math.abs(crackField - 0.5) < 0.012) v *= 0.45
      // Oil stains: a few large, very dark soft blotches.
      const oil = fbm2(x * 0.006 + 40, y * 0.006, 19, 3)
      if (oil > 0.66) v *= 0.62 - (oil - 0.66) * 0.9
      const i = (y * w + x) * 4
      color[i] = color[i + 1] = color[i + 2] = Math.max(8, v)
      color[i + 3] = 255
    }
  }
  // Height for normal: fine noise + larger bumps.
  const height = (x, y) =>
    0.5 + fbm2(x * 0.05, y * 0.05, 21, 5) * 0.4 + fbm2(x * 0.02, y * 0.02, 31, 3) * 0.2
  const normal = normalMapFromHeight(w, h, height, 1.5)
  // Roughness: high and fairly uniform (asphalt is rough); slight variation.
  const rough = grayImage(w, h, (x, y) => {
    const oil = fbm2(x * 0.006 + 40, y * 0.006, 19, 3)
    const base = 0.82 + fbm2(x * 0.1, y * 0.1, 41, 3) * 0.12
    // Oil and polished wheel tracks are smoother (more reflective).
    return oil > 0.66 ? base * 0.55 : base
  })
  addDust(color, { seed: 973, strength: 0.05, scale: 0.05 })
  return { color, normal, rough }
}

function genConcrete() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.04, y * 0.04, 51, 5)
      const v = 150 + n * 55
      // A few dark crack lines.
      const crack = fbm2(x * 0.015, y * 0.015, 61, 4)
      let c = v
      // Very subtle crack shading so the tiled ground stays clean.
      if (crack < 0.32) c = v * 0.96
      const i = (y * w + x) * 4
      color[i] = color[i + 1] = color[i + 2] = c
      color[i + 3] = 255
    }
  }
  const height = (x, y) =>
    0.5 + fbm2(x * 0.05, y * 0.05, 71, 5) * 0.35 + fbm2(x * 0.02, y * 0.02, 81, 3) * 0.15
  const normal = normalMapFromHeight(w, h, height, 1.2)
  const rough = grayImage(w, h, (x, y) => 0.9 + fbm2(x * 0.1, y * 0.1, 91, 3) * 0.08)
  // AO: darker in cracks.
  const ao = grayImage(w, h, (x, y) => {
    const crack = fbm2(x * 0.015, y * 0.015, 61, 4)
    return 0.94 + crack * 0.06
  })
  return { color, normal, rough, ao }
}

function genBrick() {
  const w = RES, h = RES
  const bh = 20 // brick height (px)
  const bw = 40 // brick width
  const gap = 3 // mortar gap
  const color = newImage(w, h)
  const height = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const row = Math.floor(y / bh)
      const offset = (row % 2) * (bw / 2)
      const bx = wrap(x - offset, bw)
      const by = wrap(y, bh)
      const inMortar = bx < gap || by < gap
      const n = fbm2(x * 0.1, y * 0.1, 101, 4)
      let r, g, b
      if (inMortar) {
        r = g = b = 170 + n * 20 // mortar
      } else {
        // red-brown brick with per-brick variation
        const shade = 0.7 + n * 0.5
        r = 150 * shade
        g = 70 * shade
        b = 50 * shade
      }
      const i = (y * w + x) * 4
      color[i] = r; color[i + 1] = g; color[i + 2] = b; color[i + 3] = 255
      // Height: mortar lower, brick higher with surface noise.
      height[i] = inMortar ? 120 : 200 + n * 55
      height[i + 1] = height[i]; height[i + 2] = height[i]; height[i + 3] = 255
    }
  }
  // Build a height function from the height image for normals.
  const heightFn = (x, y) => height[((wrap(y, h) * w) + wrap(x, w)) * 4] / 255
  const normal = normalMapFromHeight(w, h, heightFn, 2.0)
  const rough = grayImage(w, h, (x, y) => 0.85 + fbm2(x * 0.1, y * 0.1, 111, 3) * 0.1)
  const ao = grayImage(w, h, (x, y) => {
    const row = Math.floor(y / bh)
    const offset = (row % 2) * (bw / 2)
    const bx = wrap(x - offset, bw)
    const by = wrap(y, bh)
    const inMortar = bx < gap || by < gap
    return inMortar ? 0.6 : 0.95
  })
  punchWindows(color, { seed: 401, glass: [52, 58, 66], litChance: 0.08 })
  // Weathering: rain streaks down the wall, damp patches, dust on the mortar.
  addStreaks(color, { seed: 903, strength: 0.26, scale: 0.03 })
  addStains(color, { seed: 951, strength: 0.3, scale: 0.014, threshold: 0.46 })
  addDust(color, { seed: 977, strength: 0.07, scale: 0.04 })
  return { color, normal, rough, ao }
}

// Punch a window grid into a facade albedo so walls show storeys and windows
// from a distance (the emissive window map adds the night glow).
//
// The facade albedo tiles every 10 m (repeat 0.1 in materials.js), so three
// cells per tile put one window every ~3.3 m — a believable storey rhythm.
// Windows are drawn narrow and only slightly darker than the wall: from 200 m
// a high-contrast grid reads as a checkerboard, which is what we are avoiding.
function punchWindows(color, { seed = 311, glass = [92, 102, 116], litChance = 0.07 } = {}) {
  const w = RES, h = RES
  const cell = Math.max(48, Math.round(RES / 3))
  const padX = Math.round(cell * 0.3)
  const padY = Math.round(cell * 0.24)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = wrap(x, cell)
      const cy = wrap(y, cell)
      const i = (y * w + x) * 4

      // Faint slab line at the top of every storey.
      if (cy < 2) {
        color[i] *= 0.9
        color[i + 1] *= 0.9
        color[i + 2] *= 0.9
        continue
      }

      const inWindow = cx > padX && cx < cell - padX && cy > padY && cy < cell - padY
      if (!inWindow) continue

      const lit = vnoise2(Math.floor(x / cell) * 7, Math.floor(y / cell) * 7, seed)
      if (lit < litChance) {
        // A few warm, lit windows.
        color[i] = Math.min(255, 226)
        color[i + 1] = Math.min(255, 198)
        color[i + 2] = Math.min(255, 150)
      } else {
        // Cool glass, blended ~55% into the wall so it stays subtle.
        const g = 0.8 + vnoise2(x * 0.3, y * 0.3, seed + 5) * 0.35
        color[i] = Math.min(255, glass[0] * g * 0.55 + color[i] * 0.5)
        color[i + 1] = Math.min(255, glass[1] * g * 0.55 + color[i + 1] * 0.5)
        color[i + 2] = Math.min(255, glass[2] * g * 0.55 + color[i + 2] * 0.5)
      }
    }
  }
  return color
}

function genPlaster() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.06, y * 0.06, 121, 5)
      const trowel = Math.sin(x * 0.2) * 0.04
      const v = 210 + n * 35 + trowel * 255
      const i = (y * w + x) * 4
      color[i] = color[i + 1] = color[i + 2] = Math.max(180, v)
      color[i + 3] = 255
    }
  }
  const height = (x, y) => 0.5 + fbm2(x * 0.06, y * 0.06, 131, 4) * 0.25
  const normal = normalMapFromHeight(w, h, height, 0.8)
  const rough = grayImage(w, h, (x, y) => 0.7 + fbm2(x * 0.1, y * 0.1, 141, 3) * 0.15)
  const ao = grayImage(w, h, (x, y) => 0.85 + fbm2(x * 0.05, y * 0.05, 151, 3) * 0.12)
  punchWindows(color, { seed: 311 })
  // Stucco weathers with faded paint patches, water marks and dirt streaks.
  addStains(color, { seed: 961, strength: 0.26, scale: 0.01, threshold: 0.42 })
  addStreaks(color, { seed: 913, strength: 0.2, scale: 0.026 })
  addDust(color, { seed: 981, strength: 0.09, scale: 0.035 })
  return { color, normal, rough, ao }
}

function genRoof() {
  const w = RES, h = RES
  const tileH = 24
  const tileW = 48
  const gap = 2
  const color = newImage(w, h)
  const height = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const by = wrap(y, tileH)
      const inGap = by < gap
      const n = fbm2(x * 0.1, y * 0.1, 161, 4)
      // Terracotta roof tiles.
      const shade = 0.75 + n * 0.5
      const r = 160 * shade
      const g = 90 * shade
      const b = 60 * shade
      const i = (y * w + x) * 4
      color[i] = r; color[i + 1] = g; color[i + 2] = b; color[i + 3] = 255
      height[i] = inGap ? 100 : 210 + n * 45
      height[i + 1] = height[i]; height[i + 2] = height[i]; height[i + 3] = 255
    }
  }
  const heightFn = (x, y) => height[((wrap(y, h) * w) + wrap(x, w)) * 4] / 255
  const normal = normalMapFromHeight(w, h, heightFn, 2.0)
  const rough = grayImage(w, h, (x, y) => 0.8 + fbm2(x * 0.1, y * 0.1, 171, 3) * 0.12)
  const ao = grayImage(w, h, (x, y) => {
    const by = wrap(y, tileH)
    return by < gap ? 0.6 : 0.95
  })
  // Moss in the shaded tile gaps and rust streaks running down the slope.
  genRoofWeather(color)
  return { color, normal, rough, ao }
}

function genRoofWeather(color) {
  // Moss in the shaded tile gaps and rust streaks running down the slope.
  addStains(color, { seed: 931, strength: 0.34, scale: 0.009, threshold: 0.48 })
  addStreaks(color, { seed: 923, strength: 0.22, scale: 0.035 })
  return color
}

function genMetal() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.08, y * 0.08, 181, 5)
      // Painted metal: bluish-gray with brushed streaks.
      const streak = Math.sin(x * 0.15) * 0.05
      const v = 110 + n * 40 + streak * 255
      const i = (y * w + x) * 4
      color[i] = v
      color[i + 1] = v * 0.98
      color[i + 2] = v * 1.05
      color[i + 3] = 255
    }
  }
  const height = (x, y) => 0.5 + fbm2(x * 0.08, y * 0.08, 191, 4) * 0.2
  const normal = normalMapFromHeight(w, h, height, 0.6)
  const rough = grayImage(w, h, (x, y) => 0.35 + fbm2(x * 0.1, y * 0.1, 201, 3) * 0.15)
  return { color, normal, rough }
}

// Window grid: bright windows on a dark facade (emissive), plus a normal map
// with window-frame recesses. Used on building facades.
function genWindow() {
  const w = RES, h = RES
  const cell = 48 // window cell size
  const pad = 8 // frame padding
  const emissive = newImage(w, h)
  const height = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = wrap(x, cell)
      const cy = wrap(y, cell)
      const inWindow = cx > pad && cx < cell - pad && cy > pad && cy < cell - pad
      const i = (y * w + x) * 4
      if (inWindow) {
        // Randomly lit windows (some off).
        const lit = vnoise2(Math.floor(x / cell) * 3, Math.floor(y / cell) * 3, 211) > 0.25
        if (lit) {
          const warm = vnoise2(x * 0.2, y * 0.2, 221)
          emissive[i] = 230 + warm * 25
          emissive[i + 1] = 190 + warm * 30
          emissive[i + 2] = 110 + warm * 40
        } else {
          emissive[i] = 20; emissive[i + 1] = 22; emissive[i + 2] = 28
        }
        height[i] = 220 // window glass slightly raised
      } else {
        emissive[i] = 18; emissive[i + 1] = 20; emissive[i + 2] = 26 // dark wall
        height[i] = 120 // frame recessed
      }
      emissive[i + 3] = 255
      height[i + 1] = height[i]; height[i + 2] = height[i]; height[i + 3] = 255
    }
  }
  const heightFn = (x, y) => height[((wrap(y, h) * w) + wrap(x, w)) * 4] / 255
  const normal = normalMapFromHeight(w, h, heightFn, 2.0)
  return { emissive, normal }
}

function genGrass() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.05, y * 0.05, 231, 5)
      const n2 = fbm2(x * 0.15, y * 0.15, 241, 3)
      const v = 70 + n * 70 + n2 * 40
      const i = (y * w + x) * 4
      color[i] = v * 0.5
      color[i + 1] = v
      color[i + 2] = v * 0.4
      color[i + 3] = 255
    }
  }
  const height = (x, y) => 0.5 + fbm2(x * 0.05, y * 0.05, 251, 4) * 0.3
  const normal = normalMapFromHeight(w, h, height, 1.0)
  const rough = grayImage(w, h, (x, y) => 0.95)
  return { color, normal, rough }
}

// Dry earth: the city floor between buildings. Warm tan with soft patches of
// darker, damper soil and fine grain, so the ground never reads as grey slab.
function genEarth() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const patch = fbm2(x * 0.012, y * 0.012, 271, 4)
      const grain = fbm2(x * 0.12, y * 0.12, 281, 3)
      const speck = fbm2(x * 0.5, y * 0.5, 291, 2)
      const v = 0.62 + patch * 0.22 + grain * 0.1 + speck * 0.06
      const i = (y * w + x) * 4
      color[i] = Math.min(255, v * 232)
      color[i + 1] = Math.min(255, v * 208)
      color[i + 2] = Math.min(255, v * 172)
      color[i + 3] = 255
    }
  }
  addStains(color, { seed: 991, strength: 0.18, scale: 0.008, threshold: 0.55 })
  addDust(color, { seed: 993, strength: 0.07, scale: 0.02 })
  const height = (x, y) =>
    0.5 + fbm2(x * 0.02, y * 0.02, 301, 4) * 0.25 + fbm2(x * 0.2, y * 0.2, 302, 2) * 0.1
  const normal = normalMapFromHeight(w, h, height, 0.7)
  const rough = grayImage(w, h, (x, y) => 0.9 + fbm2(x * 0.05, y * 0.05, 311, 2) * 0.08)
  return { color, normal, rough }
}

function genLeaf() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm2(x * 0.04, y * 0.04, 261, 5)
      const v = 60 + n * 90
      const i = (y * w + x) * 4
      color[i] = v * 0.45
      color[i + 1] = v
      color[i + 2] = v * 0.3
      // Alpha: rounded blobs so leaves look organic when tiled.
      const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2)
      const a = d > 0.9 ? 0 : 255
      color[i + 3] = a
    }
  }
  const height = (x, y) => 0.5 + fbm2(x * 0.05, y * 0.05, 271, 4) * 0.3
  const normal = normalMapFromHeight(w, h, height, 1.0)
  return { color, normal }
}

function genBark() {
  const w = RES, h = RES
  const color = newImage(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Vertical bark ridges.
      const ridge = Math.sin(x * 0.12 + fbm2(x * 0.02, y * 0.02, 281, 4) * 6) * 0.5 + 0.5
      const n = fbm2(x * 0.05, y * 0.05, 291, 4)
      const v = 60 + ridge * 70 + n * 30
      const i = (y * w + x) * 4
      color[i] = v * 0.6
      color[i + 1] = v * 0.42
      color[i + 2] = v * 0.28
      color[i + 3] = 255
    }
  }
  const height = (x, y) => 0.5 + Math.sin(x * 0.12) * 0.2 + fbm2(x * 0.05, y * 0.05, 301, 4) * 0.2
  const normal = normalMapFromHeight(w, h, height, 1.5)
  return { color, normal }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
h_global = RES
fs.mkdirSync(OUT_DIR, { recursive: true })

const set = [
  ['asphalt', genAsphalt()],
  ['concrete', genConcrete()],
  ['brick', genBrick()],
  ['plaster', genPlaster()],
  ['roof', genRoof()],
  ['metal', genMetal()],
  ['window', genWindow()],
  ['earth', genEarth()],
  ['grass', genGrass()],
  ['leaf', genLeaf()],
  ['bark', genBark()],
]

let count = 0
for (const [name, maps] of set) {
  for (const [mapName, img] of Object.entries(maps)) {
    // The high-resolution pass only re-writes albedos.
    if (HI && (mapName !== 'color' || !HI_MAPS.includes(name))) continue
    const file = `${name}_${mapName}.png`
    const type = savePNG(file, RES, RES, img)
    count++
    console.log(`  ${file}  (${RES}x${RES}, ${type})`)
  }
}

console.log(`\nDone. ${count} textures written to ${OUT_DIR} at ${RES}px.`)
