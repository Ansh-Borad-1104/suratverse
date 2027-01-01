// World.jsx — the Surat world: cinematic real-time lighting and effects.
//
// Assembles every visual layer over the OSM-based 3D map (SuratMap):
//   - Sky + volumetric clouds (Clouds.jsx)
//   - Directional sun with camera-fitted shadow maps (SunLight.jsx)
//   - Lightformer image-based lighting (IBL) with sane intensity
//   - Atmospheric particles (Particles.jsx)
//   - The map itself (SuratMap.jsx)
//   - Realistic vegetation (Vegetation.jsx): trees + grass
//   - Post-processing (PostFX.jsx): bloom, N8AO, DoF, grain, CA, vignette,
//     ACES tone mapping, color grading, SMAA

import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { Environment, Lightformer } from '@react-three/drei'
import SuratMap from './SuratMap.jsx'
import Clouds, { skyColors } from './Clouds.jsx'
import Particles from './Particles.jsx'
import PostFX from './PostFX.jsx'
import SunLight from './SunLight.jsx'
import Vegetation from './Vegetation.jsx'
import { useSettings } from '../store/settings.js'

export default function World() {
  const timeOfDay = useSettings((s) => s.timeOfDay)
  const giEnabled = useSettings((s) => s.giEnabled)
  const { gl } = useThree()

  // Sky/ground bounce colors for the environment + hemisphere, tinted by time.
  const noon = 1 - Math.abs(timeOfDay - 0.5) * 2
  const colors = useMemo(() => skyColors(timeOfDay), [timeOfDay])
  const skyCol = colors.horizon
  const groundCol = useMemo(
    () => new THREE.Color('#6b8a5a').lerp(new THREE.Color('#8a6a3a'), 1 - noon),
    [noon]
  )

  // Match the renderer clear color to the sky horizon so cyan never shows.
  useEffect(() => {
    gl.setClearColor(skyCol, 1)
  }, [gl, skyCol])

  return (
    <>
      {/* Background matches the sky horizon. Fog starts far away and ramps
          slowly, so only the far edge of the city picks up a light haze. */}
      <color attach="background" args={[skyCol]} />
      <fog attach="fog" args={[skyCol, 7000, 24000]} />

      {/* Sky dome with raymarched volumetric clouds + moving ground shadows. */}
      <Clouds />

      {/* Procedural Lightformer IBL: no external HDRI CDN dependency, and
          modest intensities so surfaces never blow out. High preset uses a
          higher resolution cubemap for smoother reflections. */}
      <Environment
        resolution={giEnabled ? 256 : 128}
        environmentIntensity={0.65}
        background={false}
      >
        <Lightformer
          intensity={0.6}
          color={skyCol}
          position={[0, 800, 0]}
          scale={[2000, 1000, 1]}
        />
        <Lightformer
          intensity={0.25}
          color={groundCol}
          position={[0, -800, 0]}
          scale={[2000, 1000, 1]}
        />
        <Lightformer
          intensity={1.0}
          color={colors.sun}
          position={[0, 600, -1200]}
          scale={[300, 300, 1]}
        />
      </Environment>

      {/* Hemisphere light: soft sky/ground bounce fill. */}
      <hemisphereLight intensity={0.35} color={skyCol} groundColor={groundCol} />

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
