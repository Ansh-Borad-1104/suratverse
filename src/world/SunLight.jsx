// SunLight.jsx — the directional sun with a two-cascade shadow rig.
//
// A single shadow map cannot cover both a 2 m crate at the player's feet and a
// 2 km wide city skyline: the texels get so coarse that every shadow dissolves.
// So the sun is represented by two co-directional lights sharing the total
// intensity (1.2 + 1.2 = 2.4):
//
//   near cascade — a tight frustum (~500 m across) re-centred a little in front
//                  of the camera every frame. This is where crisp contact
//                  shadows, crate shadows and tree shadows live.
//   far cascade  — a wide frustum (~5 km across) fitted to the orbit target, so
//                  the city's blocks cast long shadows onto each other, the
//                  river and the streets. Lower resolution is fine at distance.
//
// Both use the quality preset's map size and bias, are re-oriented every frame
// from the time-of-day solar arc, and are split 50/50 in intensity so an
// unshadowed surface still receives the full directional sun.

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useSettings } from '../store/settings.js'
import { sunDirection, skyColors } from './Clouds.jsx'

// Total sun irradiance, split between the two cascades.
const SUN_INTENSITY = 2.4
// How far in front of the camera the crisp cascade is centred.
const NEAR_FOCUS = 160
// Half-size of the wide city cascade, in metres.
const FAR_SIZE = 2600

export default function SunLight() {
  const { shadowMapSize, shadowBias, shadowNormalBias, shadowCameraSize, timeOfDay } =
    useSettings()
  const controls = useThree((s) => s.controls)
  const camera = useThree((s) => s.camera)

  const nearRef = useRef()
  const farRef = useRef()
  // Movable light targets (one per cascade).
  const nearTarget = useMemo(() => new THREE.Object3D(), [])
  const farTarget = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    if (nearRef.current) nearRef.current.target = nearTarget
    if (farRef.current) farRef.current.target = farTarget
  }, [nearTarget, farTarget])

  // Configure shadow map resolution / bias when the preset changes. Changing
  // mapSize requires disposing the old shadow map so three rebuilds it.
  useEffect(() => {
    for (const [light, bias, normalBias, size] of [
      [nearRef.current, shadowBias, shadowNormalBias, shadowMapSize],
      // The far cascade covers ~20x the area, so it needs a much larger normal
      // bias and a lower resolution to stay free of acne and cheap to render.
      [farRef.current, shadowBias * 3, shadowNormalBias * 8, Math.max(1024, shadowMapSize / 2)],
    ]) {
      if (!light) continue
      light.shadow.mapSize.set(size, size)
      light.shadow.bias = bias
      light.shadow.normalBias = normalBias
      if (light.shadow.map) {
        light.shadow.map.dispose()
        light.shadow.map = null
      }
    }
  }, [shadowMapSize, shadowBias, shadowNormalBias])

  // Scratch vectors, reused every frame so the render loop allocates nothing.
  const scratch = useMemo(
    () => ({
      dir: new THREE.Vector3(),
      focus: new THREE.Vector3(),
      forward: new THREE.Vector3(),
    }),
    []
  )

  useFrame(() => {
    const near = nearRef.current
    const far = farRef.current
    if (!near || !far) return

    const dir = scratch.dir.copy(sunDirection(timeOfDay))
    const colors = skyColors(timeOfDay)

    // --- Near cascade: centred a little ahead of the camera ------------------
    camera.getWorldDirection(scratch.forward)
    scratch.focus
      .copy(camera.position)
      .addScaledVector(scratch.forward, NEAR_FOCUS)
    scratch.focus.y = 0

    const nearDistance = 1600
    near.position.copy(scratch.focus).addScaledVector(dir, nearDistance)
    nearTarget.position.copy(scratch.focus)
    nearTarget.updateMatrixWorld()

    const ns = shadowCameraSize
    const ncam = near.shadow.camera
    ncam.left = -ns
    ncam.right = ns
    ncam.top = ns
    ncam.bottom = -ns
    ncam.near = nearDistance - 1600
    ncam.far = nearDistance + 1600
    ncam.updateProjectionMatrix()

    // --- Far cascade: the whole city around the orbit target ------------------
    const tgt = controls && controls.target ? controls.target : scratch.focus
    const farDistance = 4200
    far.position.copy(tgt).addScaledVector(dir, farDistance)
    farTarget.position.copy(tgt)
    farTarget.updateMatrixWorld()

    const fcam = far.shadow.camera
    fcam.left = -FAR_SIZE
    fcam.right = FAR_SIZE
    fcam.top = FAR_SIZE
    fcam.bottom = -FAR_SIZE
    fcam.near = 10
    fcam.far = farDistance + 4500
    fcam.updateProjectionMatrix()

    // Shared sun colour, half the intensity each so the pair sums to one sun.
    for (const light of [near, far]) {
      light.color.copy(colors.sun)
      light.intensity = SUN_INTENSITY * 0.5
    }
  })

  return (
    <>
      <directionalLight ref={nearRef} castShadow position={[20, 1600, 20]} />
      <directionalLight ref={farRef} castShadow position={[20, 4200, 20]} />
      <primitive object={nearTarget} />
      <primitive object={farTarget} />
    </>
  )
}
