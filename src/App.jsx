// App.jsx — entry point of the SuratVerse app.
//
// Renders a full-screen React Three Fiber Canvas containing the base
// Surat world (sky, districts, Tapi River, bridges, buildings) and
// the player orbit camera.

import { Canvas } from '@react-three/fiber'
import World from './world/World.jsx'
import PlayerCamera from './player/PlayerCamera.jsx'

export default function App() {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [45, 35, 45], fov: 50 }}
      style={{ width: '100%', height: '100%' }}
    >
      <World />
      <PlayerCamera />
    </Canvas>
  )
}
