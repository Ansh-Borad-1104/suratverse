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
  grass_color: { repeat: [1, 1] },
  grass_normal: { repeat: [1, 1] },
  grass_rough: { repeat: [1, 1] },
  leaf_color: { repeat: [1, 1] },
  leaf_normal: { repeat: [1, 1] },
  bark_color: { repeat: [1, 2] },
  bark_normal: { repeat: [1, 2] },
}

// Load all textures once; cache the promise so every component shares them.
let _cachePromise = null
export function loadTextures() {
  if (_cachePromise) return _cachePromise
  _cachePromise = Promise.all(
    Object.entries(TEXTURE_FILES).map(([key, file]) => {
      return new THREE.TextureLoader()
        .loadAsync('/textures/' + file)
        .then((tex) => {
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping
          tex.anisotropy = 8
          tex.generateMipmaps = true
          const cfg = TEXTURE_CONFIG[key] || { repeat: [1, 1] }
          tex.repeat.set(cfg.repeat[0], cfg.repeat[1])
          // Albedo / emissive are sRGB; normal / roughness / AO are linear.
          const isColor = key.endsWith('_color') || key.endsWith('_emissive')
          tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
          return [key, tex]
        })
    })
  ).then((arr) => Object.fromEntries(arr))
  return _cachePromise
}

// Attach the maps a material needs, gated by texture quality (0/1/2).
function applyMaps(mat, tex, q, opts) {
  const { color, normal, rough, ao, emissive } = opts
  if (color && tex[color]) mat.map = tex[color]
  if (q >= 1) {
    if (normal && tex[normal]) mat.normalMap = tex[normal]
    if (rough && tex[rough]) mat.roughnessMap = tex[rough]
  }
  if (q >= 2) {
    if (ao && tex[ao]) mat.aoMap = tex[ao]
    if (mat.aoMap) mat.aoMapIntensity = 1.0
  }
  if (emissive && tex[emissive]) {
    mat.emissiveMap = tex[emissive]
    mat.emissive = new THREE.Color('#ffffff')
    mat.emissiveIntensity = 0.7
  }
  return mat
}

// Build the full material library for a given texture quality level.
function buildMaterials(tex, q) {
  const M = {}

  // Roads: wet asphalt so they reflect light (low roughness, slight metal).
  M.road = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, metalness: 0.1 }),
    tex,
    q,
    { color: 'asphalt_color', normal: 'asphalt_normal', rough: 'asphalt_rough' }
  )

  // Ground: concrete.
  M.ground = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, metalness: 0 }),
    tex,
    q,
    { color: 'concrete_color', normal: 'concrete_normal', rough: 'concrete_rough', ao: 'concrete_ao' }
  )

  // Bridges: concrete with a painted-metal edge look.
  M.bridge = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#b0b0b0', roughness: 0.7, metalness: 0.2 }),
    tex,
    q,
    { color: 'concrete_color', normal: 'concrete_normal', rough: 'concrete_rough', ao: 'concrete_ao' }
  )

  // Building wall: brick (old city) — albedo + window emissive/normal.
  M.brick = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0 }),
    tex,
    q,
    { color: 'brick_color', normal: 'window_normal', rough: 'brick_rough', ao: 'brick_ao', emissive: 'window_emissive' }
  )

  // Building wall: plaster (Athwa / Adajan).
  M.plaster = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0 }),
    tex,
    q,
    { color: 'plaster_color', normal: 'window_normal', rough: 'plaster_rough', ao: 'plaster_ao', emissive: 'window_emissive' }
  )

  // Roof: tile.
  M.roof = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, metalness: 0 }),
    tex,
    q,
    { color: 'roof_color', normal: 'roof_normal', rough: 'roof_rough', ao: 'roof_ao' }
  )

  // Painted metal (bridge rails, rooftop units, etc.).
  M.metal = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.8 }),
    tex,
    q,
    { color: 'metal_color', normal: 'metal_normal', rough: 'metal_rough' }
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
    { color: 'leaf_color', normal: 'leaf_normal' }
  )
  M.bark = applyMaps(
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 }),
    tex,
    q,
    { color: 'bark_color', normal: 'bark_normal' }
  )

  return M
}

// React hook: loads textures and builds materials for the current preset.
export function useMaterials() {
  const [tex, setTex] = useState(null)
  useEffect(() => {
    let alive = true
    loadTextures().then((t) => {
      if (alive) setTex(t)
    })
    return () => {
      alive = false
    }
  }, [])
  const textureQuality = useSettings((s) => s.textureQuality)
  const mats = useMemo(() => (tex ? buildMaterials(tex, textureQuality) : null), [tex, textureQuality])
  return { ready: !!tex, mats }
}
