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
import GameHUD from './hud/GameHUD.jsx'
import AreaLabels from './hud/AreaLabels.jsx'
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
        // Third-person start: on the street just behind the player, looking
        // east down the road toward the signalised junction ~120 m away, so the
        // traffic, signals and patrol cars are all in the opening view.
        // PlayerCamera.jsx trails the player or the active vehicle from here,
        // and orbit/zoom still work.
        camera={{ position: [-1325, 7.0, -2936], near: 0.3, far: 16000, fov: 55 }}
        style={{ width: '100%', height: '100%' }}
      >
        <World />
        <PlayerCamera />
      </Canvas>

      {/* District / landmark labels over the 3D scene (toggle in Visuals). */}
      <AreaLabels />

      {/* Gameplay readout: vehicle, speed, wanted level, offences. */}
      <GameHUD />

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
