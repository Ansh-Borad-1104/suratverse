// World.jsx — the Surat world: cinematic real-time lighting and effects.
//
// Assembles every visual layer over the OSM-based 3D map (SuratMap):
//   - Sky + volumetric clouds (Clouds.jsx)
//   - Directional sun with camera-fitted shadow maps (SunLight.jsx)
//   - HDRI image-based lighting (IBL) via a drei <Environment preset="...">
//     from Poly Haven (CC0). Falls back to a Lightformer-built environment on
//     lower presets, so the "high" preset gets true global illumination.
//   - Atmospheric particles (Particles.jsx)
//   - The map itself (SuratMap.jsx)
//   - Realistic vegetation (Vegetation.jsx): trees + grass
//   - Post-processing (PostFX.jsx): bloom, N8AO, DoF, grain, CA, vignette,
//     ACES tone mapping, color grading, SMAA
//
// The sky, orbit camera and OSM map from the previous version are preserved.

import * as THREE from 'three'
import { Environment, Lightformer } from '@react-three/drei'
import SuratMap from './SuratMap.jsx'
import Clouds from './Clouds.jsx'
import Particles from './Particles.jsx'
import PostFX from './PostFX.jsx'
import SunLight from './SunLight.jsx'
import Vegetation from './Vegetation.jsx'
import { useSettings } from '../store/settings.js'

// Pick a Poly Haven CC0 HDRI preset that matches the time of day.
function hdriPreset(timeOfDay) {
  if (timeOfDay < 0.28) return 'dawn' // sunrise
  if (timeOfDay > 0.72) return 'sunset' // sunset
  return 'city' // midday urban sky
}

export default function World() {
  const timeOfDay = useSettings((s) => s.timeOfDay)
  const giEnabled = useSettings((s) => s.giEnabled)

  // Sun-tinted sky/ground colors for the fallback environment + hemisphere.
  // Warm at sunrise/sunset, neutral at noon.
  const noon = 1 - Math.abs(timeOfDay - 0.5) * 2
  const skyCol = new THREE.Color('#bcd6f2').lerp(
    new THREE.Color('#f2a05a'),
    1 - noon
  )
  const groundCol = new THREE.Color('#6b8a5a').lerp(
    new THREE.Color('#8a6a3a'),
    1 - noon
  )

  return (
    <>
      {/* Background color (fallback; the Clouds sky dome covers the view). */}
      <color attach="background" args={['#bcd6f2']} />

      {/* Gentle distance fog so the city fades into the sky. */}
      <fog attach="fog" args={['#d9e8f5', 1500, 5200]} />

      {/* Sky dome with raymarched volumetric clouds + moving ground shadows. */}
      <Clouds />

      {/* Image-based lighting. High preset: a real HDRI from Poly Haven (CC0)
          gives true global illumination. Lower presets: a lightweight
          Lightformer environment. */}
      {giEnabled ? (
        <Environment
          resolution={256}
          preset={hdriPreset(timeOfDay)}
          background={false}
        />
      ) : (
        <Environment resolution={256} background={false}>
          {/* Sky dome of light. */}
          <Lightformer
            intensity={1.1}
            color={skyCol}
            position={[0, 800, 0]}
            scale={[2000, 1000, 1]}
          />
          {/* Ground bounce light. */}
          <Lightformer
            intensity={0.5}
            color={groundCol}
            position={[0, -800, 0]}
            scale={[2000, 1000, 1]}
          />
          {/* A sun disk in the environment for warm direct indirect light. */}
          <Lightformer
            intensity={2.2}
            color="#fff2d8"
            position={[0, 600, -1200]}
            scale={[300, 300, 1]}
          />
        </Environment>
      )}

      {/* Hemisphere light: sky/ground bounce for soft ambient fill. */}
      <hemisphereLight intensity={0.5} color={skyCol} groundColor={groundCol} />

      {/* Directional sun with camera-fitted, high-res soft shadow maps. */}
      <SunLight />

      {/* Atmospheric particles: dust, birds, smoke. */}
      <Particles />

      {/* The OSM-based 3D map of Surat. */}
      <SuratMap />

      {/* Realistic vegetation: trees + grass. */}
      <Vegetation />

      {/* Cinematic post-processing. */}
      <PostFX />
    </>
  )
}
