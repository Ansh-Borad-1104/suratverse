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
export const TEXTURE_QUALITY = { LOW: 0, MEDIUM: 1, HIGH: 2 }

// The three quality presets.
export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    textureQuality: TEXTURE_QUALITY.LOW,
    shadowMapSize: 1024,
    shadowBias: -0.0004,
    shadowNormalBias: 0.06,
    shadowCameraSize: 900,
    cloudSteps: 10,
    cloudNoiseScale: 1.1,
    cloudTrails: 3,
    aoEnabled: false, // SSAO/N8AO
    aoQuality: 0,
    giEnabled: false, // real-time GI (light probe)
    ssgiEnabled: false,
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
    shadowMapSize: 2048,
    shadowBias: -0.0003,
    shadowNormalBias: 0.04,
    shadowCameraSize: 1100,
    cloudSteps: 16,
    cloudNoiseScale: 0.85,
    cloudTrails: 5,
    aoEnabled: true,
    aoQuality: 1,
    giEnabled: false,
    ssgiEnabled: false,
    bloomEnabled: true,
    bloomIntensity: 0.12,
    dofEnabled: true,
    grainEnabled: true,
    caEnabled: false,
    aaEnabled: true,
    treeCount: 5000,
    grassCount: 2200,
    dpr: [1, 2],
  },
  high: {
    label: 'High',
    textureQuality: TEXTURE_QUALITY.HIGH,
    shadowMapSize: 4096,
    shadowBias: -0.0002,
    shadowNormalBias: 0.03,
    shadowCameraSize: 1400,
    cloudSteps: 26,
    cloudNoiseScale: 0.7,
    cloudTrails: 8,
    aoEnabled: true,
    aoQuality: 2,
    giEnabled: true, // real-time GI via a light probe
    ssgiEnabled: true, // reserved: no SSGI pass in postprocessing v6; see README
    bloomEnabled: true,
    bloomIntensity: 0.18,
    dofEnabled: true,
    grainEnabled: true,
    caEnabled: true,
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

  // Time of day for the sun / clouds: 0 = sunrise, 0.5 = noon, 1 = sunset.
  timeOfDay: 0.5,
  setTimeOfDay: (t) => set({ timeOfDay: Math.max(0, Math.min(1, t)) }),

  // Independent toggles (the panel exposes these for medium/high).
  toggleDOF: () => set((s) => ({ dofEnabled: !s.dofEnabled })),
  toggleGrain: () => set((s) => ({ grainEnabled: !s.grainEnabled })),
  toggleCA: () => set((s) => ({ caEnabled: !s.caEnabled })),
}))
