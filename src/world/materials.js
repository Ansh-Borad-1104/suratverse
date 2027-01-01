// materials.js — PBR material library for the realistic Surat world.
//
// Loads the procedural texture set from /textures/ once (cached across
// components) and builds MeshStandardMaterial instances with the maps each
// quality preset allows:
//   - low:     albedo only
//   - medium:  albedo + normal + roughness
//   - high:    albedo + normal + roughness + AO
//
// All world-space UVs are generated in meters (see SuratMap.jsx / Vegetation
// .jsx), so each texture has a fixed, sensible repeat set here.

import * as THREE from 'three'
import { useEffect, useMemo, useState } from 'react'
import { useSettings } from '../store/settings.js'

// Texture file list. Each entry is keyed by a short name.
export const TEXTURE_FILES = {
  asphalt_color: 'asphalt_color.png',
  asphalt_normal: 'asphalt_normal.png',
  asphalt_rough: 'asphalt_rough.png',
  concrete_color: 'concrete_color.png',
  concrete_normal: 'concrete_normal.png',
  concrete_rough: 'concrete_rough.png',
  concrete_ao: 'concrete_ao.png',
  brick_color: 'brick_color.png',
  brick_normal: 'brick_normal.png',
  brick_rough: 'brick_rough.png',
  brick_ao: 'brick_ao.png',
  plaster_color: 'plaster_color.png',
  plaster_normal: 'plaster_normal.png',
  plaster_rough: 'plaster_rough.png',
  plaster_ao: 'plaster_ao.png',
  roof_color: 'roof_color.png',
  roof_normal: 'roof_normal.png',
  roof_rough: 'roof_rough.png',
  roof_ao: 'roof_ao.png',
  metal_color: 'metal_color.png',
  metal_normal: 'metal_normal.png',
  metal_rough: 'metal_rough.png',
  window_emissive: 'window_emissive.png',
  window_normal: 'window_normal.png',
  earth_color: 'earth_color.png',
  earth_normal: 'earth_normal.png',
  earth_rough: 'earth_rough.png',
  grass_color: 'grass_color.png',
  grass_normal: 'grass_normal.png',
  grass_rough: 'grass_rough.png',
  leaf_color: 'leaf_color.png',
  leaf_normal: 'leaf_normal.png',
  bark_color: 'bark_color.png',
  bark_normal: 'bark_normal.png',
}

// Per-texture repeat (tiles per meter) and color space. UVs are in meters for
// world-scale surfaces; small props use [0,1] UVs with repeat 1.
const TEXTURE_CONFIG = {
  asphalt_color: { repeat: [0.05, 1] },
  asphalt_normal: { repeat: [0.05, 1] },
  asphalt_rough: { repeat: [0.05, 1] },
  concrete_color: { repeat: [0.02, 0.02] },
  concrete_normal: { repeat: [0.02, 0.02] },
  concrete_rough: { repeat: [0.02, 0.02] },
  concrete_ao: { repeat: [0.02, 0.02] },
  brick_color: { repeat: [0.1, 0.1] },
  brick_normal: { repeat: [0.1, 0.1] },
  brick_rough: { repeat: [0.1, 0.1] },
  brick_ao: { repeat: [0.1, 0.1] },
  plaster_color: { repeat: [0.1, 0.1] },
  plaster_normal: { repeat: [0.1, 0.1] },
  plaster_rough: { repeat: [0.1, 0.1] },
  plaster_ao: { repeat: [0.1, 0.1] },
  roof_color: { repeat: [0.2, 0.2] },
  roof_normal: { repeat: [0.2, 0.2] },
  roof_rough: { repeat: [0.2, 0.2] },
  roof_ao: { repeat: [0.2, 0.2] },
  metal_color: { repeat: [0.1, 0.1] },
  metal_normal: { repeat: [0.1, 0.1] },
  metal_rough: { repeat: [0.1, 0.1] },
  // Window grid: ~3 m horizontal spacing, ~3.2 m (one floor) vertical.
  window_emissive: { repeat: [0.031, 0.029] },
  window_normal: { repeat: [0.031, 0.029] },
  // UVs are in world metres: 0.07 = one tile every ~14 m, fine enough to read
  // as gravel/dirt underfoot without obvious tiling.
  earth_color: { repeat: [0.07, 0.07] },
  earth_normal: { repeat: [0.07, 0.07] },
  earth_rough: { repeat: [0.07, 0.07] },
  grass_color: { repeat: [1, 1] },
  grass_normal: { repeat: [1, 1] },
  grass_rough: { repeat: [1, 1] },
  leaf_color: { repeat: [1, 1] },
  leaf_normal: { repeat: [1, 1] },
  bark_color: { repeat: [1, 2] },
  bark_normal: { repeat: [1, 2] },
}

// Muted fallback colors used when an albedo texture is missing or fails to
// load, so a broken map can never turn surfaces bright yellow or red.
const FALLBACK_COLORS = {
  asphalt_color: '#4c4f52',
  concrete_color: '#9c988f',
  brick_color: '#a46852',
  plaster_color: '#d5cec0',
  roof_color: '#a96348',
  metal_color: '#7e878e',
  grass_color: '#537a43',
  leaf_color: '#477239',
  bark_color: '#6b513b',
}

// Dashed lane-marking texture. Roads are drawn with UV u in metres along the
// centreline, so a repeat of 1/12 gives one dash every 12 m.
function makeLaneTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 8
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 64, 8)
  ctx.fillStyle = '#f3efe2'
  ctx.fillRect(0, 2, 24, 4)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(1 / 12, 1)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

// Load all textures once; cache the promise so every component shares them.
// Each texture fails independently: a missing/broken file yields null and the
// material falls back to a plain muted color instead of blocking the scene.
// Albedos that also exist at 2K (generated locally with
// `node scripts/make-textures.js --hi`). On the high preset these are loaded
// from /textures/2k; if that folder has not been generated the loader quietly
// falls back to the 1K file, so the repo stays small by default.
const HI_ALBEDOS = new Set([
  'asphalt_color',
  'brick_color',
  'plaster_color',
  'roof_color',
])

let _cachePromise = null
export function loadTextures(textureSize = 1024) {
  const cacheKey = textureSize >= 2048 ? 'hi' : 'lo'
  if (_cachePromise && _cachePromise.key === cacheKey) return _cachePromise.promise
  const loader = new THREE.TextureLoader()
  const promise = Promise.all(
    Object.entries(TEXTURE_FILES).map(([key, file]) => {
      const hi = textureSize >= 2048 && HI_ALBEDOS.has(key)
      const url = hi ? '/textures/2k/' + file : '/textures/' + file
      const load = () =>
        loader.loadAsync(url).catch((err) => {
          if (!hi) throw err
          // 2K set not generated: fall back to the 1K albedo.
          return loader.loadAsync('/textures/' + file)
        })
      return load()
        .then((tex) => {
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping
          tex.anisotropy = 8
          tex.generateMipmaps = true
          const cfg = TEXTURE_CONFIG[key] || { repeat: [1, 1] }
          tex.repeat.set(cfg.repeat[0], cfg.repeat[1])
          // Albedo / emissive are sRGB; normal / roughness / AO are linear.
          const isColor = key.endsWith('_color') || key.endsWith('_emissive')
          tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
          // All world geometries provide a single UV set (channel 0).
          if (key.endsWith('_ao')) tex.channel = 0
          return [key, tex]
        })
        .catch((err) => {
          console.warn('Texture failed to load, using muted fallback:', file, err)
          return [key, null]
        })
    })
  ).then((arr) => Object.fromEntries(arr))
  _cachePromise = { key: cacheKey, promise }
  return promise
}

// Attach the maps a material needs, gated by texture quality (0/1/2).
function applyMaps(mat, tex, q, opts) {
  const { color, normal, rough, ao, emissive, env } = opts
  // How strongly the image-based lighting (sky + ground bounce) is reflected.
  mat.envMapIntensity = env ?? 1
  if (color) {
    if (tex[color]) mat.map = tex[color]
    else mat.color.set(FALLBACK_COLORS[color] || '#8e8a82')
  }
  if (q >= 1) {
    if (normal && tex[normal]) mat.normalMap = tex[normal]
    if (rough && tex[rough]) mat.roughnessMap = tex[rough]
  }
  if (q >= 2) {
    if (ao && tex[ao]) mat.aoMap = tex[ao]
    if (mat.aoMap) mat.aoMapIntensity = 0.8
  }
  if (emissive && tex[emissive]) {
    mat.emissiveMap = tex[emissive]
    mat.emissive = new THREE.Color('#ffffff')
    mat.emissiveIntensity = 0.3
  }
  return mat
}

// Build the full material library for a given texture quality level.
function buildMaterials(tex, q) {
  const M = {}

  // Roads: wet asphalt so they reflect light (low roughness, slight metal).
  M.road = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#8d9094', roughness: 0.72, metalness: 0.05 }),
    tex,
    q,
    { color: 'asphalt_color', normal: 'asphalt_normal', rough: 'asphalt_rough', env: 0.9 }
  )

  // Ground: dry land — the concrete albedo tinted to a muted tan so the city
  // floor reads as earth/concrete rather than a blue-grey slab.
  M.ground = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ddc9a2', roughness: 0.95, metalness: 0 }),
    tex,
    q,
    { color: 'earth_color', normal: 'earth_normal', rough: 'earth_rough', env: 0.85 }
  )

  // River banks: damp earth / sand along the water's edge.
  // Damp sand/silt at the water's edge: earth maps, darker and wetter than the
  // dry ground so the shoreline reads as a separate material.
  M.bank = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#8a7551', roughness: 0.82, metalness: 0 }),
    tex,
    q,
    { color: 'earth_color', normal: 'earth_normal', rough: 'earth_rough', env: 0.9 }
  )

  // Parks, gardens and open fields: grass at a coarser world scale.
  M.park = new THREE.MeshStandardMaterial({ color: '#8faa63', roughness: 0.95, metalness: 0 })
  // Open fields / farmland: dry olive, so green marks parks rather than the
  // whole countryside.
  M.field = new THREE.MeshStandardMaterial({ color: '#a8a672', roughness: 0.98, metalness: 0 })
  if (tex.grass_color) {
    const parkMap = tex.grass_color.clone()
    parkMap.repeat.set(0.06, 0.06)
    parkMap.needsUpdate = true
    M.park.map = parkMap
  }
  if (q >= 1 && tex.grass_normal) {
    const parkNormal = tex.grass_normal.clone()
    parkNormal.repeat.set(0.06, 0.06)
    parkNormal.needsUpdate = true
    M.park.normalMap = parkNormal
  }
  // Fields share the grass maps at a coarser repeat.
  if (tex.grass_color) {
    const fieldMap = tex.grass_color.clone()
    fieldMap.repeat.set(0.03, 0.03)
    fieldMap.needsUpdate = true
    M.field.map = fieldMap
  }

  // Lane paint: dashed white markings on top of major roads.
  M.lane = new THREE.MeshBasicMaterial({
    map: makeLaneTexture(),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  M.laneEdge = new THREE.MeshBasicMaterial({ color: '#e8e3d2', toneMapped: false })

  // Bridges: concrete with a painted-metal edge look.
  M.bridge = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#b0b0b0', roughness: 0.7, metalness: 0.2 }),
    tex,
    q,
    { color: 'concrete_color', normal: 'concrete_normal', rough: 'concrete_rough', ao: 'concrete_ao' }
  )

  // Building wall: brick (old city) — albedo + window emissive.
  M.brick = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0 }),
    tex,
    q,
    { color: 'brick_color', normal: 'brick_normal', rough: 'brick_rough', ao: 'brick_ao', emissive: 'window_emissive', env: 0.75 }
  )

  // Building wall: plaster (Athwa / Adajan).
  M.plaster = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0 }),
    tex,
    q,
    { color: 'plaster_color', normal: 'plaster_normal', rough: 'plaster_rough', ao: 'plaster_ao', emissive: 'window_emissive', env: 0.8 }
  )

  // Roof: tile.
  M.roof = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, metalness: 0 }),
    tex,
    q,
    { color: 'roof_color', normal: 'roof_normal', rough: 'roof_rough', ao: 'roof_ao', env: 0.9 }
  )

  // Painted metal (bridge rails, rooftop units, etc.).
  M.metal = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.8 }),
    tex,
    q,
    { color: 'metal_color', normal: 'metal_normal', rough: 'metal_rough', env: 1.4 }
  )

  // Vegetation.
  M.grass = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0, side: THREE.DoubleSide }),
    tex,
    q,
    { color: 'grass_color', normal: 'grass_normal', rough: 'grass_rough' }
  )
  M.leaf = applyMaps(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.8,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: true,
      alphaTest: 0.5,
    }),
    tex,
    q,
    { color: 'leaf_color', normal: 'leaf_normal', env: 0.6 }
  )
  M.bark = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 }),
    tex,
    q,
    { color: 'bark_color', normal: 'bark_normal', env: 0.5 }
  )

  return M
}

// React hook: loads textures and builds materials for the current preset.
export function useMaterials() {
  const [tex, setTex] = useState(null)
  const textureSize = useSettings((s) => s.textureSize)
  useEffect(() => {
    let alive = true
    loadTextures(textureSize).then((t) => {
      if (alive) setTex(t)
    })
    return () => {
      alive = false
    }
  }, [textureSize])
  const textureQuality = useSettings((s) => s.textureQuality)
  const mats = useMemo(() => (tex ? buildMaterials(tex, textureQuality) : null), [tex, textureQuality])
  return { ready: !!tex, mats }
}
