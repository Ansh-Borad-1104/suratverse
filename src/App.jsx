// App.jsx — entry point of the SuratVerse app.
//
// Renders a full-screen React Three Fiber Canvas containing the OSM-based
// Surat world (SuratMap) and the player orbit camera, plus a small
// OpenStreetMap attribution overlay in the corner.

import { Canvas } from '@react-three/fiber'
import World from './world/World.jsx'
import PlayerCamera from './player/PlayerCamera.jsx'

export default function App() {
  return (
    <>
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [900, 500, 900], fov: 50 }}
        style={{ width: '100%', height: '100%' }}
      >
        <World />
        <PlayerCamera />
      </Canvas>

      {/* OpenStreetMap attribution overlay, bottom-right corner. */}
      <div
        style={{
          position: 'absolute',
          right: 12,
          bottom: 8,
          color: '#ffffff',
          fontSize: 12,
          fontFamily: 'sans-serif',
          background: 'rgba(20, 20, 20, 0.6)',
          padding: '3px 8px',
          borderRadius: 4,
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      >
        Map data © OpenStreetMap contributors
      </div>
    </>
  )
}
