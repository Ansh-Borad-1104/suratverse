// PostFX.jsx — cinematic post-processing for the Surat world.
//
// Composes, in order:
//   - Bloom        — glow on bright water reflections and sunlit edges
//   - N8AO         — contact/ambient occlusion in alleys between buildings
//   - Vignette     — cinematic darkening at the edges
//   - ToneMapping  — ACES Filmic tone mapping
//   - Color grade  — subtle brightness/contrast + saturation
//   - SMAA         — anti-aliasing on the final image
//
// Every heavy effect is gated by the `useSettings` store, so the "low",
// "medium" and "high" presets (see src/store/settings.js and the HUD panel)
// can turn features on/off and tune their strength without code changes.
//
// Note: SSGI is not available in this version of `postprocessing` (v6 has no
// SSGI pass), so N8AO above covers the ambient-occlusion / indirect-light
// role. The store keeps an `ssgiEnabled` flag reserved for a future backend.

import {
  EffectComposer,
  Bloom,
  N8AO,
  Vignette,
  ToneMapping,
  SMAA,
  BrightnessContrast,
  HueSaturation,
} from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, VignetteTechnique } from 'postprocessing'
import { useSettings } from '../store/settings.js'

export default function PostFX() {
  const {
    aoEnabled,
    aoQuality,
    bloomEnabled,
    bloomIntensity,
    aaEnabled,
  } = useSettings()

  return (
    <EffectComposer multisampling={0} enableNormalPass={false} depthBuffer>
      {/* Bloom on bright surfaces (water glint, sunlit edges). */}
      {bloomEnabled && (
        <Bloom
          luminanceThreshold={0.85}
          luminanceSmoothing={0.12}
          mipmapBlur
          radius={0.7}
          levels={5}
          intensity={bloomIntensity}
          blendFunction={BlendFunction.ADD}
        />
      )}

      {/* N8AO contact shadows in alleys and under bridges. */}
      {aoEnabled && (
        <N8AO
          aoRadius={4}
          distanceFalloff={1}
          intensity={1.2}
          quality={aoQuality}
          aoSamples={1}
          denoiseSamples={4}
          denoiseRadius={0.5}
          halfRes
          screenSpaceRadius
          depthAwareUpsampling
        />
      )}

      {/* Cinematic edge vignette. */}
      <Vignette
        technique={VignetteTechnique.DEFAULT}
        offset={0.35}
        darkness={0.85}
        eskil={false}
      />

      {/* ACES Filmic tone mapping. */}
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />

      {/* Subtle color grading for a filmic look. */}
      <BrightnessContrast brightness={0.02} contrast={1.06} />
      <HueSaturation saturation={1.04} hue={0} />

      {/* Anti-aliasing on the final image. */}
      {aaEnabled && <SMAA />}
    </EffectComposer>
  )
}
