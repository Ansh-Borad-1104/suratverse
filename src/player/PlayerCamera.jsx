// PlayerCamera.jsx — the player camera for looking around the city.
//
// A simple orbit camera (drag to orbit, scroll to zoom, right-drag to pan).
// The default view sits ~45 m above the Tapi River, looking across the water
// at the dense riverside city skyline. Distance limits are tuned for the
// full city-scale OSM map so you can zoom out to see the whole layout or in
// to inspect a district.

import { OrbitControls } from '@react-three/drei'

// Matches the Canvas camera position in App.jsx; OrbitControls looks toward
// the nearby riverfront / old city so the app opens on a street-level view.
const INITIAL_TARGET = [-1320, 10, -2970]

export default function PlayerCamera() {
  return (
    <OrbitControls
      makeDefault
      target={INITIAL_TARGET}
      enableDamping
      dampingFactor={0.08}
      minDistance={20}
      maxDistance={12000}
      maxPolarAngle={Math.PI / 2}
    />
  )
}
