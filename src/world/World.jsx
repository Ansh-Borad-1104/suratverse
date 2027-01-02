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

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { Environment, Lightformer } from '@react-three/drei'
import SuratMap from './SuratMap.jsx'
import PhysicsLayer from './Physics.jsx'
import { sunDisc } from './sunDisc.js'
import Clouds, { skyColors, sunDirection } from './Clouds.jsx'
import Particles from './Particles.jsx'
import PostFX from './PostFX.jsx'
import SunLight from './SunLight.jsx'
import Vegetation from './Vegetation.jsx'
import TrafficSignals from './TrafficSignals.jsx'
import PlayerController from '../player/PlayerController.jsx'
import Police from '../agents/Police.jsx'
import { useSettings } from '../store/settings.js'

export default function World() {
  const timeOfDay = useSettings((s) => s.timeOfDay)
  const giEnabled = useSettings((s) => s.giEnabled)
  const godRays = useSettings((s) => s.godRays)
  const sunRef = useRef()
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
          slowly, so the far end of the city picks up real aerial perspective
          while the street the player stands in stays crisp. */}
      <color attach="background" args={[skyCol]} />
      <fog attach="fog" args={[skyCol, 500, 11000]} />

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

      {/* Light-probe global illumination (high preset): a spherical-harmonics
          probe built from the sky and ground bounce colours, so diffuse light
          arrives from above and bounces back off the ground. Three's LightProbe
          is the cheapest real GI primitive and needs no extra render pass. */}
      {giEnabled && <SkyLightProbe sky={skyCol} ground={groundCol} />}

      {/* Sun billboard: the anchor mesh the god-ray pass projects from. Only
          rendered when god rays are on, and sized so it never reads as a disc
          in the sky at street level. */}
      {godRays && (
        <mesh
          ref={(m) => {
            sunRef.current = m
            sunDisc.mesh = m
          }}
          position={sunDirection(timeOfDay).clone().multiplyScalar(9000)}
        >
          <sphereGeometry args={[420, 16, 12]} />
          <meshBasicMaterial color={colors.sun} toneMapped={false} fog={false} />
        </mesh>
      )}

      {/* Rapier physics: gravity, terrain, building cuboids, the falling test
          props — and, inside the same world, the player, vehicles, AI traffic
          and the police patrol. */}
      <PhysicsLayer>
        <PlayerController />
        <TrafficSignals />
        <Police />
      </PhysicsLayer>

      {/* Cinematic post-processing. */}
      <PostFX />
    </>
  )
}

/**
 * SkyLightProbe — spherical-harmonics ambient probe built from the sky and
 * ground colours. L0 carries the average radiance (ambient fill); the L1 band
 * carries the vertical gradient, which is what makes overhangs and the
 * undersides of trees pick up ground bounce instead of going flat black.
 */
function SkyLightProbe({ sky, ground }) {
  const sh = useMemo(() => {
    const skyC = new THREE.Color(sky)
    const groundC = new THREE.Color(ground)
    const arr = new Float32Array(27)
    // L0 (band 0): averaged sky/ground radiance.
    const l0 = skyC.clone().multiplyScalar(0.62).add(groundC.clone().multiplyScalar(0.38))
    arr[0] = l0.r
    arr[1] = l0.g
    arr[2] = l0.b
    // L1 (band 1, Y axis): sky above minus ground below.
    const dy = skyC.clone().sub(groundC).multiplyScalar(0.32)
    arr[6] = dy.r
    arr[7] = dy.g
    arr[8] = dy.b
    return arr
  }, [sky, ground])
  return <lightProbe args={[sh]} intensity={1.35} />
}
