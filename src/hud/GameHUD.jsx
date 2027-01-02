// GameHUD.jsx — the gameplay readout: vehicle, speed, wanted level, offences.
//
// The 3D simulation never pushes React state; instead this panel polls the
// `runtime` object and the game store 10 times a second. That keeps a 60 fps
// drive from re-rendering the React tree while still feeling live to the player.

import { useEffect, useState } from 'react'
import { runtime, useGame, MODE_LABEL, MAX_POLICE, MAX_AI_TRAFFIC, OFFENCE } from '../store/game.js'

const SPEED_LIMIT_KMH = 43

export default function GameHUD() {
  const mode = useGame((s) => s.mode)
  const wanted = useGame((s) => s.wanted)
  const offenses = useGame((s) => s.offenses)
  const chase = useGame((s) => s.chase)
  const spotted = useGame((s) => s.spotted)
  const warning = useGame((s) => s.warning)

  const [snap, setSnap] = useState({ speed: 0, nearest: null, prompt: '' })
  const [, force] = useState(0)

  useEffect(() => {
    const id = setInterval(() => {
      setSnap({
        speed: Math.abs(runtime.speed) * 3.6,
        nearest: runtime.nearestVehicle,
      })
      force((n) => n + 1)
    }, 100)
    return () => clearInterval(id)
  }, [])

  const kmh = Math.round(snap.speed)
  const over = kmh > SPEED_LIMIT_KMH + 4
  const stars = Math.ceil(wanted)
  const warningAge = warning ? (performance.now() - warning.at) / 1000 : 99
  const showWarning = warning && warningAge < 4.5

  return (
    <div
      style={{
        position: 'absolute',
        left: 12,
        bottom: 12,
        minWidth: 232,
        padding: '10px 12px',
        borderRadius: 8,
        background: 'rgba(16, 18, 22, 0.72)',
        border: '1px solid rgba(255,255,255,0.08)',
        color: '#fff',
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        fontSize: 12,
        pointerEvents: 'none',
        userSelect: 'none',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontWeight: 700, letterSpacing: '0.06em', fontSize: 11, opacity: 0.75 }}>
          {MODE_LABEL[mode].toUpperCase()}
        </span>
        <span style={{ display: 'flex', gap: 3 }}>
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} style={{ opacity: i <= stars ? 1 : 0.18, fontSize: 12 }}>
              ★
            </span>
          ))}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 2 }}>
        <span
          style={{
            fontSize: 26,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            color: over ? '#ff8a5c' : '#fff',
          }}
        >
          {kmh}
        </span>
        <span style={{ opacity: 0.6, fontSize: 11 }}>km/h</span>
        <span style={{ marginLeft: 'auto', opacity: 0.5, fontSize: 10 }}>
          limit {SPEED_LIMIT_KMH}
        </span>
      </div>

      {/* speed bar */}
      <div style={{ height: 3, background: 'rgba(255,255,255,0.12)', borderRadius: 2, marginTop: 6 }}>
        <div
          style={{
            height: 3,
            width: `${Math.min(100, (kmh / 140) * 100)}%`,
            background: over ? '#ff7a4a' : '#5ea9ff',
            borderRadius: 2,
            transition: 'width 90ms linear',
          }}
        />
      </div>

      <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', opacity: 0.8 }}>
        <span>Offences {offenses}</span>
        <span style={{ color: chase ? '#ff6b4a' : spotted ? '#ffb547' : 'rgba(255,255,255,0.6)' }}>
          {chase ? '● PURSUED' : spotted ? '● SPOTTED' : '● CLEAR'}
        </span>
      </div>

      {mode === 'walk' && snap.nearest && (
        <div style={{ marginTop: 6, color: '#9fd3ff' }}>
          Press F to ride the {snap.nearest}
        </div>
      )}

      {showWarning && (
        <div
          style={{
            marginTop: 8,
            padding: '6px 8px',
            borderRadius: 5,
            background: 'rgba(180, 40, 30, 0.85)',
            fontWeight: 600,
            animation: 'none',
          }}
        >
          🚨 {warning.text} — pull over
          <div style={{ fontWeight: 400, opacity: 0.85, fontSize: 11, marginTop: 2 }}>
            {OFFENCE_RULE_TEXT}
          </div>
        </div>
      )}

      <div style={{ marginTop: 8, fontSize: 10, lineHeight: 1.45, opacity: 0.55 }}>
        WASD move · Shift run/fast · Space brake · 1/2/3 foot/bike/car · F enter/exit
        <br />
        {MAX_POLICE} officers · {MAX_AI_TRAFFIC} AI cars on patrol
      </div>
    </div>
  )
}

const OFFENCE_RULE_TEXT = `Speeding over ${SPEED_LIMIT_KMH} km/h, running a red light, or driving against traffic`
