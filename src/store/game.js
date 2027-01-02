// game.js — gameplay state shared by the player, vehicles, police and traffic.
//
// There are two layers on purpose:
//
//   - `useGame` (zustand) holds *slow* state that the HUD and panels render:
//     the active vehicle, the wanted level, the offence count and the warning
//     banner. It changes a handful of times per second at most.
//   - `runtime` is a plain mutable object holding *fast* state that changes
//     every frame (positions, headings, speed, signal phases, the AI fleets).
//     Nothing in `runtime` is React state, so a 60 fps simulation never
//     re-renders the React tree — the HUD polls it at 10 Hz instead.
//
// Every gameplay system (player, vehicles, police, traffic, HUD) talks through
// these two objects, which keeps the systems decoupled: adding another agent
// means reading `runtime` and reporting through `reportOffence`, nothing else.

import { create } from 'zustand'
import * as THREE from 'three'

// The player starts on a side street ~100 m from the Chowk intersection, on the
// city bank of the Tapi, with the castle and the river in view.
export const START = { x: -1310, z: -2940 }

export const MODES = ['walk', 'bike', 'car']
export const MODE_LABEL = { walk: 'On foot', bike: 'Bike', car: 'Car' }

// Offence weights: how much wanted level each rule break adds.
export const OFFENCE = {
  speeding: { weight: 0.45, label: 'Speeding' },
  redLight: { weight: 0.8, label: 'Ran a red light' },
  wrongSide: { weight: 0.55, label: 'Wrong side of the road' },
}

export const MAX_AI_TRAFFIC = 14 // instanced AI cars
export const MAX_POLICE = 5

// The DOM overlays (area labels) need the live render camera. PlayerCamera
// publishes it here once; nothing else writes it.
export const cameraRuntime = { camera: null }

export const runtime = {
  // --- the player -------------------------------------------------------
  playerPos: new THREE.Vector3(START.x, 0, START.z),
  playerHeading: 0,
  onGround: true,
  // --- vehicles ---------------------------------------------------------
  // Parked just down the street from the player, on the left-hand side.
  vehiclePos: {
    bike: new THREE.Vector3(START.x + 9, 0, START.z + 1),
    car: new THREE.Vector3(START.x + 16, 0, START.z - 4),
  },
  vehicleHeading: { bike: 1.5, car: 1.45 },
  speed: 0, // m/s of the active entity
  heading: 0,
  // --- camera follow target (whichever entity is active) ----------------
  followPos: new THREE.Vector3(START.x, 1.4, START.z),
  // --- world systems ----------------------------------------------------
  signals: [], // { x, z, state: 'red'|'amber'|'green', timer }
  traffic: [], // AI cars: { x, z, heading }
  police: [], // patrol officers: { x, z, heading, chasing }
  nearestVehicle: null, // 'bike' | 'car' | null — drives the F prompt
  offenceQueue: [], // [{ kind, t }] — consumed by the police
  hud: { mode: 'walk', speedKmh: 0, wanted: 0, offenses: 0, chase: false, warning: null },
}

/** Queue a traffic offence for the police to notice. */
export function reportOffence(kind) {
  if (!OFFENCE[kind]) return
  runtime.offenceQueue.push({ kind, t: performance.now() })
  if (runtime.offenceQueue.length > 40) runtime.offenceQueue.shift()
}

// Rate limiter so one continuous offence (e.g. holding the throttle) is
// reported as one offence, not sixty per second.
const lastReport = {}
export function reportOffenceThrottled(kind, everyMs = 7000) {
  const now = performance.now()
  if (lastReport[kind] && now - lastReport[kind] < everyMs) return false
  lastReport[kind] = now
  reportOffence(kind)
  return true
}

export const useGame = create((set, get) => ({
  mode: 'walk',
  wanted: 0, // 0..5, fractional; HUD shows ceil()
  offenses: 0,
  chase: false,
  spotted: false,
  warning: null, // { text, at }

  setMode: (mode) => {
    if (get().mode === mode) return
    runtime.mode = mode
    set({ mode })
  },

  /** Police raise the wanted level when they witness an offence. */
  raiseWanted: (kind) => {
    const def = OFFENCE[kind]
    if (!def) return
    const wanted = Math.min(5, get().wanted + def.weight)
    set({
      wanted,
      offenses: get().offenses + 1,
      spotted: true,
      warning: { text: def.label, at: performance.now() },
    })
  },

  /** Called by the police once per second. */
  tick: (dt, { spotted, chase }) => {
    const s = get()
    // Wanted decays while nobody is actively chasing.
    const decay = chase ? 0.015 : 0.075
    const wanted = Math.max(0, s.wanted - decay * dt)
    if (Math.abs(wanted - s.wanted) < 0.005 && spotted === s.spotted && chase === s.chase) return
    set({ wanted, spotted, chase })
  },

  /** Persist the HUD numbers so React only re-renders at 10 Hz. */
  pushHud: (hud) => set(hud),

  clearWanted: () => set({ wanted: 0, chase: false, spotted: false }),
}))
