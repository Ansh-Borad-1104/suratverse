// settings.js — global quality/visual settings for the Surat world.
//
// A Zustand store with three presets ("low", "medium", "high") that control
// every rendering feature of the realistic Surat world:
//   - texture quality (which PBR maps are attached) and shadow settings
//   - volumetric cloud quality
//   - contact shadows (N8AO) and real-time GI (light probe)
//   - bloom, depth of field, film grain, chromatic aberration, anti-aliasing
//   - vegetation density (trees / grass) for level-of-detail
//   - sun time-of-day (sunrise / noon / sunset) for clouds + sun
//
// Components read these values via `useSettings()`, so switching a preset in
// the HUD panel immediately reconfigures materials, shadows, clouds, AO, GI,
// post-processing and vegetation density.

import { create } from 'zustand'

// Texture quality levels:
//   0 = albedo only (low)
//   1 = albedo + normal + roughness (medium)
//   2 = albedo + normal + roughness + AO (high)
//
// `textureSize` selects which mip source the loader prefers: 1K maps on
// low/medium, the 2K albedos on high (see scripts/make-textures.js --hi).
export const TEXTURE_QUALITY = { LOW: 0, MEDIUM: 1, HIGH: 2 }

// The three quality presets.
export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    textureQuality: TEXTURE_QUALITY.LOW,
    textureSize: 1024,
    terrainSegments: 96,
    buildingDetailRadius: 1200,
    physicsEnabled: true,
    shadowMapSize: 1024,
    shadowBias: -0.0004,
    shadowNormalBias: 0.06,
    shadowCameraSize: 420,
    cloudSteps: 10,
    cloudNoiseScale: 1.1,
    cloudTrails: 3,
    aoEnabled: false, // SSAO/N8AO
    aoQuality: 0,
    giEnabled: false, // light-probe GI (sky + ground bounce)
    ssgiEnabled: false,
    godRays: false,
    bloomEnabled: false,
    bloomIntensity: 0.08,
    dofEnabled: false,
    grainEnabled: false,
    caEnabled: false,
    aaEnabled: false,
    treeCount: 2500,
    grassCount: 1200,
    dpr: [1, 1],
  },
  medium: {
    label: 'Medium',
    textureQuality: TEXTURE_QUALITY.MEDIUM,
    textureSize: 1024,
    terrainSegments: 160,
    buildingDetailRadius: 2600,
    physicsEnabled: true,
    shadowMapSize: 2048,
    shadowBias: -0.0003,
    shadowNormalBias: 0.04,
    shadowCameraSize: 620,
    cloudSteps: 16,
    cloudNoiseScale: 0.85,
    cloudTrails: 5,
    aoEnabled: true,
    aoQuality: 1,
    giEnabled: false,
    ssgiEnabled: false,
    godRays: false,
    bloomEnabled: true,
    bloomIntensity: 0.12,
    dofEnabled: false,
    grainEnabled: false,
    caEnabled: false,
    aaEnabled: true,
    treeCount: 5000,
    grassCount: 2200,
    dpr: [1, 2],
  },
  high: {
    label: 'High',
    textureQuality: TEXTURE_QUALITY.HIGH,
    textureSize: 2048,
    terrainSegments: 256,
    buildingDetailRadius: 4200,
    physicsEnabled: true,
    shadowMapSize: 4096,
    shadowBias: -0.0002,
    shadowNormalBias: 0.03,
    shadowCameraSize: 900,
    cloudSteps: 26,
    cloudNoiseScale: 0.7,
    cloudTrails: 8,
    aoEnabled: true,
    aoQuality: 2,
    giEnabled: true, // light-probe GI: sky + ground bounce, SSGI-style ambient
    ssgiEnabled: true, // reserved: no SSGI pass in postprocessing v6; see README
    godRays: true,
    bloomEnabled: true,
    bloomIntensity: 0.18,
    dofEnabled: false,
    grainEnabled: false,
    caEnabled: false,
    aaEnabled: true,
    treeCount: 9000,
    grassCount: 4000,
    dpr: [1, 2],
  },
}

const DEFAULT_PRESET = 'medium'

// Flatten a preset into the live store fields.
function flatten(presetName) {
  const p = QUALITY_PRESETS[presetName]
  return { preset: presetName, ...p }
}

export const useSettings = create((set, get) => ({
  ...flatten(DEFAULT_PRESET),

  // Switch to a named preset and re-derive every field.
  setPreset: (name) => {
    if (!QUALITY_PRESETS[name]) return
    set(flatten(name))
  },

  // District / landmark labels over the world (gameplay overlay, on by default).
  labelsEnabled: true,

  // Time of day for the sun / clouds: 0 = sunrise, 0.5 = noon, 1 = sunset.
  // Opens at late morning: the sun sits ~40 deg up, which gives the long raking
  // shadows and warm haze that read as photographic rather than flat.
  timeOfDay: 0.22,
  setTimeOfDay: (t) => set({ timeOfDay: Math.max(0, Math.min(1, t)) }),

  // Independent toggles (the panel exposes these for medium/high).
  toggleDOF: () => set((s) => ({ dofEnabled: !s.dofEnabled })),
  toggleGrain: () => set((s) => ({ grainEnabled: !s.grainEnabled })),
  toggleCA: () => set((s) => ({ caEnabled: !s.caEnabled })),

  // Gameplay overlays: district / landmark names drawn over the 3D scene.
  toggleLabels: () => set((s) => ({ labelsEnabled: !s.labelsEnabled })),

  // Physics can be paused from the panel (useful when inspecting geometry).
  togglePhysics: () => set((s) => ({ physicsEnabled: !s.physicsEnabled })),
}))
