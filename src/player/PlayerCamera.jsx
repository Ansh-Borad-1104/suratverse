// PlayerCamera.jsx — the orbit camera that follows whatever you are driving.
//
// Orbit, pan and zoom all keep working exactly as before (drag / scroll /
// right-drag): the controls own the camera offset. Gameplay only moves the
// *target* — smoothly, with critical damping — and translates the camera by the
// same delta so your chosen orbit angle and zoom are preserved while the camera
// trails the player, the bike or the car.
//
// A soft floor keeps the camera from dropping under the river bank when you
// orbit low, and the live camera is published on `cameraRuntime` so the DOM
// overlays (area labels) can project world anchors without their own Canvas.

import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { START, cameraRuntime, runtime } from '../store/game.js'
import { terrainHeight } from '../world/terrain.js'

// The camera opens behind the player, looking down the street toward the castle.
const INITIAL_TARGET = [START.x, 2.6, START.z]

export default function PlayerCamera() {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  const smoothed = useRef(new THREE.Vector3(START.x, 2.6, START.z))
  const delta = useMemo(() => new THREE.Vector3(), [])

  useFrame((_, rawDt) => {
    cameraRuntime.camera = camera
    if (!controls) return
    const dt = Math.min(rawDt || 0.016, 0.05)

    // Exponential smoothing: frame-rate independent, and it settles in ~0.25 s.
    const k = 1 - Math.pow(0.0015, dt)
    smoothed.current.lerp(runtime.followPos, k)

    delta.copy(smoothed.current).sub(controls.target)
    controls.target.copy(smoothed.current)
    // Move the camera with the target: the user's orbit offset is untouched.
    camera.position.add(delta)

    // Keep the lens above the ground so low orbits do not clip into the bank.
    const floor = terrainHeight(camera.position.x, camera.position.z) + 2.2
    if (camera.position.y < floor) camera.position.y = floor
  })

  return (
    <OrbitControls
      makeDefault
      target={INITIAL_TARGET}
      enableDamping
      dampingFactor={0.08}
      minDistance={4}
      maxDistance={6000}
      maxPolarAngle={Math.PI / 2 - 0.02}
    />
  )
}
