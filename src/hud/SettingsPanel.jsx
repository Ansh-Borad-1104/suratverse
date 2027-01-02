// SettingsPanel.jsx — an on-screen control panel for the Surat world
// visuals. Switches the rendering quality preset ("low", "medium", "high"),
// scrubs the sun time-of-day (sunrise → noon → sunset), and toggles the
// cinematic effects (depth of field, film grain, chromatic aberration,
// vegetation density) so the cinematic lighting can be explored live.
//
// The panel reads/writes the Zustand store in src/store/settings.js, which
// every visual component subscribes to, so changes apply immediately.

import { useSettings, QUALITY_PRESETS } from '../store/settings.js'

// A small labeled toggle row.
function ToggleRow({ label, value, onChange }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 6,
      }}
    >
      <span style={{ opacity: 0.85 }}>{label}</span>
      <button
        onClick={onChange}
        style={{
          padding: '2px 10px',
          border: value ? '1px solid #3a6ea5' : '1px solid #555',
          background: value ? '#3a6ea5' : 'transparent',
          color: '#fff',
          borderRadius: 4,
          cursor: 'pointer',
          fontSize: 11,
          minWidth: 48,
        }}
      >
        {value ? 'On' : 'Off'}
      </button>
    </div>
  )
}

export default function SettingsPanel() {
  const {
    preset,
    setPreset,
    timeOfDay,
    setTimeOfDay,
    dofEnabled,
    toggleDOF,
    grainEnabled,
    toggleGrain,
    caEnabled,
    toggleCA,
    physicsEnabled,
    togglePhysics,
    labelsEnabled,
    toggleLabels,
  } = useSettings()

  const timeLabel = (() => {
    if (timeOfDay < 0.15) return 'Sunrise'
    if (timeOfDay < 0.4) return 'Morning'
    if (timeOfDay < 0.6) return 'Noon'
    if (timeOfDay < 0.85) return 'Afternoon'
    return 'Sunset'
  })()

  return (
    <div
      style={{
        position: 'absolute',
        top: 12,
        left: 12,
        background: 'rgba(20, 20, 20, 0.7)',
        color: '#fff',
        fontFamily: 'sans-serif',
        fontSize: 13,
        padding: '10px 12px',
        borderRadius: 6,
        pointerEvents: 'auto',
        minWidth: 230,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 14 }}>
        Visuals
      </div>

      {/* Quality presets. */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ marginBottom: 4, opacity: 0.8 }}>Quality</div>
        <div style={{ display: 'flex', gap: 6 }}>
          {Object.keys(QUALITY_PRESETS).map((key) => {
            const active = preset === key
            return (
              <button
                key={key}
                onClick={() => setPreset(key)}
                style={{
                  flex: 1,
                  padding: '4px 0',
                  border: active ? '1px solid #fff' : '1px solid #555',
                  background: active ? '#3a6ea5' : 'transparent',
                  color: '#fff',
                  borderRadius: 4,
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                {QUALITY_PRESETS[key].label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Time of day slider. */}
      <div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginBottom: 4,
            opacity: 0.8,
          }}
        >
          <span>Time of day</span>
          <span>{timeLabel}</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={timeOfDay}
          onChange={(e) => setTimeOfDay(parseFloat(e.target.value))}
          style={{ width: '100%' }}
        />
      </div>

      {/* Cinematic effect toggles (available on medium/high presets). */}
      <ToggleRow label="Depth of field" value={dofEnabled} onChange={toggleDOF} />
      <ToggleRow label="Film grain" value={grainEnabled} onChange={toggleGrain} />
      <ToggleRow label="Chroma aberr." value={caEnabled} onChange={toggleCA} />
      <ToggleRow label="Physics (9.81 m/s²)" value={physicsEnabled} onChange={togglePhysics} />
      <ToggleRow label="Area labels" value={labelsEnabled} onChange={toggleLabels} />
    </div>
  )
}
