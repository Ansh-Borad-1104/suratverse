// world.js — shared runtime state produced by the map and consumed by systems.
//
// SuratMap builds the city geometry, then publishes what other systems need:
//
//   - `colliders`: axis-aligned boxes for the buildings around the opening
//     view, turned into static Rapier cuboids by src/world/Physics.jsx;
//   - `waterY`: the water surface height, so physics and gameplay know where
//     the river is;
//   - `ready`: true once the city exists (physics waits for it).
//
// Keeping this in a store (rather than prop-drilling through World.jsx) means
// the player controller and future agents can read the same collider set
// without the map component having to know about them.

import { create } from 'zustand'

export const useWorldStore = create((set) => ({
  ready: false,
  colliders: [],
  waterY: 0.35,
  setWorld: (next) => set(next),
}))
