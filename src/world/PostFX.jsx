// PostFX.jsx — cinematic post-processing for the Surat world.
//
// Composes, in order:
//   - Bloom          — glow on bright water reflections and sunlit edges
//   - N8AO           — contact/ambient occlusion in alleys between buildings
//   - DepthOfField   — subtle focal blur for a photographic look
//   - ChromaticAberration — lens color fringing (cinematic)
//   - Noise          — film grain
//   - Vignette       — cinematic darkening at the edges
//   - ToneMapping    — ACES Filmic tone mapping
//   - Color grade    — subtle brightness/contrast + saturation
//   - SMAA           — anti-aliasing on the final image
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
  DepthOfField,
  Noise,
  ChromaticAberration,
} from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, VignetteTechnique } from 'postprocessing'
import * as THREE from 'three'
import { useSettings } from '../store/settings.js'

// Camera focus distance for DoF (world meters). The orbit camera typically
// orbits 500-1400m out around the city center, so focusing near 1100m keeps
// the city crisp while the very near ground and the far horizon blur gently.
const FOCUS_DISTANCE = 1100

export default function PostFX() {
  const {
    aoEnabled,
    aoQuality,
    bloomEnabled,
    bloomIntensity,
    aaEnabled,
    dofEnabled,
    grainEnabled,
    caEnabled,
  } = useSettings()

  // N8AO's `quality` prop is a string enum, not a number.
  const aoQualityStr = ['low', 'medium', 'high'][aoQuality] || 'medium'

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
          quality={aoQualityStr}
          aoSamples={1}
          denoiseSamples={4}
          denoiseRadius={0.5}
          halfRes
          screenSpaceRadius
          depthAwareUpsampling
        />
      )}

      {/* Depth of field — photographic focal blur. */}
      {dofEnabled && (
        <DepthOfField
          focusDistance={FOCUS_DISTANCE}
          focusRange={500}
          bokehScale={0.3}
        />
      )}

      {/* Chromatic aberration — lens color fringing at the edges. */}
      {caEnabled && (
        <ChromaticAberration
          blendFunction={BlendFunction.NORMAL}
          offset={new THREE.Vector2(0.0004, 0.0004)}
          radialModulation={true}
          modulationOffset={0.0008}
        />
      )}

      {/* Film grain — subtle photographic texture. */}
      {grainEnabled && <Noise premultiply blendFunction={BlendFunction.ADD} opacity={0.04} />}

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
