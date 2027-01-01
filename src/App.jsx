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

// Matches the sky horizon at noon (see Clouds.jsx: skyColors). Keeping the
// renderer clear color in sync with the horizon means cyan never shows through.
export const HORIZON_COLOR = '#bcd6f2'

export default function App() {
  // Pixel ratio per quality preset (low caps at 1, medium/high allow 2).
  const dpr = useSettings((s) => s.dpr)

  return (
    <>
      <Canvas
        shadows
        // PCF shadow filtering. ACES Filmic tone mapping and sRGB output are
        // set explicitly here; the EffectComposer in PostFX.jsx applies its
        // own ACES pass to the final composited frame.
        gl={{
          shadowMap: { type: THREE.PCFShadowMap },
          outputColorSpace: THREE.SRGBColorSpace,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.0,
        }}
        onCreated={({ gl }) => gl.setClearColor(new THREE.Color(HORIZON_COLOR), 1)}
        dpr={dpr}
        // Start 45 m above the Tapi, just off the south bank, looking across
        // the water at the dense riverside old city. The far plane is large
        // enough for the full OSM city (~27 km) and the camera-following dome.
        camera={{ position: [-1620, 16, -3170], near: 0.5, far: 16000, fov: 50 }}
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
