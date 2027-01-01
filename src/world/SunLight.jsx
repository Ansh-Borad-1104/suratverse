// SunLight.jsx — the directional sun with high-resolution, camera-fitted
// shadow maps.
//
// Instead of a single giant shadow frustum, the shadow camera is "tightly
// fitted to the camera view": every frame the light (and its orthographic
// shadow camera) is re-centred on the orbit controls' target and sized to a
// radius from the preset. This keeps shadow detail crisp around wherever the
// player is looking — a practical, robust stand-in for full cascaded shadow
// maps that stays simple and well-commented.
//
// Soft shadows use PCFSoftShadowMap (set on the renderer in App), and the
// shadow bias + normal bias come from the quality preset to avoid acne.

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useSettings } from '../store/settings.js'
import { sunDirection, skyColors } from './Clouds.jsx'

export default function SunLight() {
  const {
    shadowMapSize,
    shadowBias,
    shadowNormalBias,
    shadowCameraSize,
    timeOfDay,
  } = useSettings()

  // The orbit controls instance (set by <OrbitControls makeDefault> in
  // PlayerCamera). Subscribed as a hook at the top level: in R3F v8,
  // useThree() returns state directly and useThree.getState() was removed.
  const controls = useThree((s) => s.controls)

  const lightRef = useRef()
  // A dedicated target object so we can move the shadow frustum with it.
  const target = useMemo(() => new THREE.Object3D(), [])

  // Wire the light's target to our movable object once mounted.
  useLayoutEffect(() => {
    if (lightRef.current) lightRef.current.target = target
  }, [target])

  // Configure shadow map resolution / bias when the preset changes. Changing
  // mapSize requires disposing the old shadow map so three rebuilds it.
  useEffect(() => {
    const light = lightRef.current
    if (!light) return
    light.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    light.shadow.bias = shadowBias
    light.shadow.normalBias = shadowNormalBias
    // Force the shadow map to be rebuilt at the new resolution.
    if (light.shadow.map) {
      light.shadow.map.dispose()
      light.shadow.map = null
    }
  }, [shadowMapSize, shadowBias, shadowNormalBias])

  // Re-fit the shadow camera to the orbit target every frame.
  useFrame(() => {
    const light = lightRef.current
    if (!light) return
    const tgt = controls && controls.target ? controls.target : new THREE.Vector3(0, 0, 0)

    // Sun direction + color from the current time-of-day.
    const dir = sunDirection(timeOfDay)
    const colors = skyColors(timeOfDay)
    const distance = 2200

    // Position the light so it shines from the sun direction toward the target.
    light.position.copy(tgt).add(dir.clone().multiplyScalar(distance))
    target.position.copy(tgt)
    target.updateMatrixWorld()

    // Tightly fit the orthographic shadow frustum around the target.
    const s = shadowCameraSize
    const cam = light.shadow.camera
    cam.left = -s
    cam.right = s
    cam.top = s
    cam.bottom = -s
    cam.near = 10
    cam.far = distance + 3000
    cam.updateProjectionMatrix()

    // Warm light at sunrise/sunset, neutral midday. Keep intensity moderate
    // so ACES tone mapping preserves detail in concrete and plaster.
    light.color.copy(colors.sun)
    light.intensity = 2.4
  })

  return (
    <>
      <directionalLight
        ref={lightRef}
        castShadow
        position={[20, 2200, 20]}
      >
        {/* Shadow settings are applied via effect above; declare the camera. */}
      </directionalLight>
      {/* Moveable shadow target. */}
      <primitive object={target} />
    </>
  )
}
