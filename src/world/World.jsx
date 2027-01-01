// World.jsx — the base Surat world: sky, lighting, districts, river,
// bridges and buildings. This is what the main Canvas renders.
//
// The player camera lives separately in src/player/PlayerCamera.jsx.

import Districts from './Districts.jsx'
import River from './River.jsx'
import Bridges from './Bridges.jsx'
import Buildings from './Buildings.jsx'

export default function World() {
  return (
    <>
      {/* Warm daytime sky. This sets the background color of the scene. */}
      <color attach="background" args={['#87ceeb']} />

      {/* Soft fog so the distance fades gently into the sky color. */}
      <fog attach="fog" args={['#d9e8f5', 50, 200]} />

      {/* Gentle ambient light so nothing is pitch black. */}
      <ambientLight intensity={0.6} />

      {/* Directional sunlight with soft shadows, like a midday sun. */}
      <directionalLight
        position={[20, 30, 10]}
        intensity={1.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-80}
        shadow-camera-right={80}
        shadow-camera-top={80}
        shadow-camera-bottom={-80}
      />

      {/* The city itself: ground, river, bridges, buildings. */}
      <Districts />
      <River />
      <Bridges />
      <Buildings />
    </>
  )
}
