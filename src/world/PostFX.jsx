// PostFX.jsx — cinematic post-processing for the Surat world.
//
// Composes, in order:
//   - Bloom          — glow on very bright highlights only
//   - N8AO           — contact/ambient occlusion in alleys between buildings
//   - DepthOfField   — subtle focal blur for a photographic look
//   - ChromaticAberration — lens color fringing (cinematic)
//   - Vignette       — gentle cinematic darkening at the edges
//   - ToneMapping    — ACES Filmic tone mapping
//   - Film grain     — subtle photographic texture (after tone mapping so
//                      bloom cannot amplify it into sparkles)
//   - Color grade    — subtle, in-range brightness/contrast + saturation
//   - SMAA           — anti-aliasing on the final image
//
// Every heavy effect is gated by the `useSettings` store, so the "low",
// "medium" and "high" presets (see src/store/settings.js and the HUD panel)
// can turn features on/off and tune their strength without code changes.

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
  GodRays,
} from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, VignetteTechnique } from 'postprocessing'
import * as THREE from 'three'
import { useSettings } from '../store/settings.js'
import { sunDisc } from './sunDisc.js'

// Focus distance in world meters for the street-level start view.
const FOCUS_DISTANCE = 260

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
    godRays,
  } = useSettings()

  // N8AO's `quality` prop is a string enum, not a number.
  const aoQualityStr = ['low', 'medium', 'high'][aoQuality] || 'medium'

  return (
    <EffectComposer multisampling={0} enableNormalPass={false} depthBuffer>
      {/* Volumetric sun shafts through the haze. Only on the high preset, and
          only once the sun billboard from World.jsx exists. */}
      {godRays && sunDisc.mesh && (
        <GodRays
          sun={sunDisc.mesh}
          samples={60}
          density={0.92}
          decay={0.92}
          weight={0.32}
          exposure={0.28}
          clampMax={1}
          blur
        />
      )}

      {/* Bloom on very bright highlights only (high luminance threshold). */}
      {bloomEnabled && (
        <Bloom
          luminanceThreshold={1.35}
          luminanceSmoothing={0.05}
          mipmapBlur
          radius={0.65}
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
          intensity={0.8}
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
          focusRange={900}
          bokehScale={0.15}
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

      {/* Cinematic edge vignette. */}
      <Vignette
        technique={VignetteTechnique.DEFAULT}
        offset={0.3}
        darkness={0.35}
        eskil={false}
      />

      {/* ACES Filmic tone mapping. */}
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />

      {/* Film grain — subtle photographic texture, placed after bloom/tone
          mapping so it does not create sparkly highlights. */}
      {grainEnabled && <Noise premultiply blendFunction={BlendFunction.ADD} opacity={0.02} />}

      {/* Subtle, in-range color grading (both values must stay in [-1, 1]). */}
      <BrightnessContrast brightness={0} contrast={0.03} />
      <HueSaturation saturation={0.03} hue={0} />

      {/* Anti-aliasing on the final image. */}
      {aaEnabled && <SMAA />}
    </EffectComposer>
  )
}
