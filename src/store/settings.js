// settings.js — global quality/visual settings for the Surat world.
//
// A Zustand store with three presets ("low", "medium", "high") that control
// the rendering features described in the README "Visuals" section:
//   - shadow resolution, bias and camera size
//   - volumetric cloud quality (raymarch steps / noise scale)
//   - contact shadows (N8AO) and whether it is enabled
//   - bloom intensity and whether it is enabled
//   - anti-aliasing (SMAA)
//   - sun time-of-day (sunrise / noon / sunset) for clouds + sun
//
// Components read these values via `useSettings()`, so switching a preset in
// the HUD panel immediately reconfigures shadows, clouds, AO, bloom and AA.

import { create } from 'zustand'

// The three quality presets. Tuned so "medium" stays playable on a typical
// GPU while "high" enables the heaviest effects.
export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    shadowMapSize: 1024,
    shadowBias: -0.001,
    shadowNormalBias: 0.05,
    shadowCameraSize: 900, // ortho half-size around the camera target (m)
    cloudSteps: 10,
    cloudNoiseScale: 1.1,
    cloudTrails: 3,
    aoEnabled: false,
    aoQuality: 'performance',
    bloomEnabled: false,
    bloomIntensity: 0.4,
    aaEnabled: false,
    dpr: [1, 1],
  },
  medium: {
    label: 'Medium',
    shadowMapSize: 2048,
    shadowBias: -0.0005,
    shadowNormalBias: 0.03,
    shadowCameraSize: 1100,
    cloudSteps: 16,
    cloudNoiseScale: 0.85,
    cloudTrails: 5,
    aoEnabled: true,
    aoQuality: 'performance',
    bloomEnabled: true,
    bloomIntensity: 0.6,
    aaEnabled: true,
    dpr: [1, 2],
  },
  high: {
    label: 'High',
    shadowMapSize: 4096,
    shadowBias: -0.0003,
    shadowNormalBias: 0.02,
    shadowCameraSize: 1400,
    cloudSteps: 26,
    cloudNoiseScale: 0.7,
    cloudTrails: 8,
    aoEnabled: true,
    aoQuality: 'high',
    bloomEnabled: true,
    bloomIntensity: 0.9,
    aaEnabled: true,
    dpr: [1, 2],
    // SSGI / baked lightmap are intentionally not wired: this version of
    // `postprocessing` (v6) has no SSGI pass. N8AO above provides the
    // contact/ambient-occlusion role. The flag is kept for future use.
    ssgiEnabled: false,
  },
}

const DEFAULT_PRESET = 'medium'

// Flatten a preset into the live store fields so components can read them
// directly without looking up the preset object every time.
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
  // Exposed as a slider in the HUD so the cinematic lighting can be scrubbed.
  timeOfDay: 0.5,
  setTimeOfDay: (t) => set({ timeOfDay: Math.max(0, Math.min(1, t)) }),
}))
