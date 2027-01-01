// App.jsx — entry point of the SuratVerse app.
//
// Renders a full-screen React Three Fiber Canvas with our base Scene
// (sky, sun, ground, orbit camera). Everything 3D lives in Scene.jsx.

import { Canvas } from '@react-three/fiber'
import Scene from './world/Scene.jsx'

export default function App() {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [15, 12, 15], fov: 50 }}
      style={{ width: '100%', height: '100%' }}
    >
      <Scene />
    </Canvas>
  )
}
