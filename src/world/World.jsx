// World.jsx — the Surat world: sky, lighting, and the OSM-based 3D map.
//
// The base map (ground, Tapi River, roads, bridges, buildings, landmarks)
// is rendered by SuratMap.jsx from OpenStreetMap data. The sky, sun and
// orbit camera are kept from the original setup.

import SuratMap from './SuratMap.jsx'

export default function World() {
  return (
    <>
      {/* Warm daytime sky. This sets the background color of the scene. */}
      <color attach="background" args={['#87ceeb']} />

      {/* Soft fog so the distance fades gently into the sky color. */}
      <fog attach="fog" args={['#d9e8f5', 1500, 5000]} />

      {/* Gentle ambient light so nothing is pitch black. */}
      <ambientLight intensity={0.6} />

      {/* Directional sunlight with soft shadows, like a midday sun. */}
      <directionalLight
        position={[20, 40, 20]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-2500}
        shadow-camera-right={2500}
        shadow-camera-top={2500}
        shadow-camera-bottom={-2500}
        shadow-camera-near={1}
        shadow-camera-far={8000}
      />

      {/* The real 3D map of Surat from OpenStreetMap data. */}
      <SuratMap />
    </>
  )
}
