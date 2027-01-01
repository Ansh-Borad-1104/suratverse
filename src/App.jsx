// App.jsx — entry point of the SuratVerse app.
//
// Renders a full-screen React Three Fiber Canvas containing the cinematic
// Surat world (World.jsx: OSM map, sky, clouds, particles, post-processing)
// and the player orbit camera, plus an OpenStreetMap attribution overlay and
// a small visuals/quality settings panel.

import * as THREE from 'three'
import { Canvas } from '@react-three/fiber'
import World from './world/World.jsx'
import PlayerCamera from './player/PlayerCamera.jsx'
import SettingsPanel from './hud/SettingsPanel.jsx'
import { useSettings } from './store/settings.js'

export default function App() {
  // Pixel ratio per quality preset (low caps at 1, medium/high allow 2).
  const dpr = useSettings((s) => s.dpr)

  return (
    <>
      <Canvas
        shadows
        // Soft (PCF) shadow filtering. The EffectComposer in World.jsx takes
        // over tone mapping + color space, so we leave it unset here.
        gl={{ shadowMap: { type: THREE.PCFSoftShadowMap } }}
        dpr={dpr}
        camera={{ position: [900, 500, 900], fov: 50 }}
        style={{ width: '100%', height: '100%' }}
      >
        <World />
        <PlayerCamera />
      </Canvas>

      {/* Visuals / quality settings panel (top-left). */}
      <SettingsPanel />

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
