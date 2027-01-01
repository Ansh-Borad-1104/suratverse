// PlayerCamera.jsx — the player camera for looking around the city.
//
// For now this is a simple orbit camera (drag to orbit, scroll to
// zoom, right-drag to pan). Fly / first-person controls can be added
// here later without touching the world code.

import { OrbitControls } from '@react-three/drei'

export default function PlayerCamera() {
  return (
    <OrbitControls
      makeDefault
      target={[0, 0, 0]}
      enableDamping
      dampingFactor={0.08}
      minDistance={5}
      maxDistance={150}
      maxPolarAngle={Math.PI / 2 - 0.05}
    />
  )
}
