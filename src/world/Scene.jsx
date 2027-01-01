// Scene.jsx — the base 3D world for SuratVerse.
//
// Right now this is just the starting point: sky, sun, ground and a
// camera you can orbit around. The river, buildings and agents will
// be added here (or in their own components) in later steps.

import { OrbitControls } from '@react-three/drei'

export default function Scene() {
  return (
    <>
      {/* Warm daytime sky. This sets the background color of the scene. */}
      <color attach="background" args={['#87ceeb']} />

      {/* Soft fog so the distance fades gently into the sky color. */}
      <fog attach="fog" args={['#d9e8f5', 30, 120]} />

      {/* Gentle ambient light so nothing is pitch black. */}
      <ambientLight intensity={0.6} />

      {/* Directional sunlight with shadows, like a midday sun. */}
      <directionalLight
        position={[20, 30, 10]}
        intensity={1.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-50}
        shadow-camera-right={50}
        shadow-camera-top={50}
        shadow-camera-bottom={-50}
      />

      {/* Large flat ground plane in a muted city-green color. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#7a9a6d" />
      </mesh>

      {/* Orbit camera: drag to look around, scroll to zoom, right-drag to pan. */}
      <OrbitControls
        makeDefault
        target={[0, 0, 0]}
        maxPolarAngle={Math.PI / 2}
        minDistance={5}
        maxDistance={80}
      />
    </>
  )
}
