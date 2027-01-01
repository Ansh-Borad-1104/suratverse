// PlayerCamera.jsx — the player camera for looking around the city.
//
// A simple orbit camera (drag to orbit, scroll to zoom, right-drag to pan).
// The distance limits are tuned for the full city-scale OSM map so you can
// zoom out to see the whole layout or in to inspect a district.

import { OrbitControls } from '@react-three/drei'

export default function PlayerCamera() {
  return (
    <OrbitControls
      makeDefault
      target={[0, 0, 0]}
      enableDamping
      dampingFactor={0.08}
      minDistance={20}
      maxDistance={3500}
      maxPolarAngle={Math.PI / 2 - 0.05}
    />
  )
}
