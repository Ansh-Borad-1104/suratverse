// collide.js — cheap solid-world queries for gameplay.
//
// The physics layer already owns the *authoritative* colliders, but gameplay
// needs predictions ("can I walk/steer here?") dozens of times per frame, and
// asking Rapier for that is both slower and more fragile than a grid lookup.
// The building boxes published by SuratMap are axis-aligned cuboids, so a 2D
// grid test is exact enough for movement and costs microseconds.
//
// Physics still runs underneath: vehicles and the player are kinematic bodies
// inside the same Rapier world, and the building cuboids are the same boxes
// used here.

import { useWorldStore } from '../store/world.js'

const CELL = 80
let grid = null
let count = 0

function build() {
  const boxes = useWorldStore.getState().colliders || []
  grid = new Map()
  count = boxes.length
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    const x0 = Math.floor((b.x - b.hx) / CELL)
    const x1 = Math.floor((b.x + b.hx) / CELL)
    const z0 = Math.floor((b.z - b.hz) / CELL)
    const z1 = Math.floor((b.z + b.hz) / CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cx + ',' + cz
        let list = grid.get(key)
        if (!list) grid.set(key, (list = []))
        list.push(b)
      }
    }
  }
}

/** True when the point (with radius r) is inside a building footprint. */
export function blocked(x, z, r = 0.9) {
  if (!grid) build()
  if (count === 0) return false
  const cell = grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL))
  if (!cell) return false
  for (let i = 0; i < cell.length; i++) {
    const b = cell[i]
    if (
      x > b.x - b.hx - r &&
      x < b.x + b.hx + r &&
      z > b.z - b.hz - r &&
      z < b.z + b.hz + r
    ) {
      return true
    }
  }
  return false
}

/**
 * Slide a movement against buildings: try the full move, then each axis alone.
 * Returns the accepted position (writes into `out`).
 */
export function resolveMove(x, z, dx, dz, r, out) {
  if (!blocked(x + dx, z + dz, r)) {
    out.x = x + dx
    out.z = z + dz
    return out
  }
  if (!blocked(x + dx, z, r)) {
    out.x = x + dx
    out.z = z
    return out
  }
  if (!blocked(x, z + dz, r)) {
    out.x = x
    out.z = z + dz
    return out
  }
  out.x = x
  out.z = z
  return out
}

/** Rebuild after the map publishes a new collider set. */
export function resetColliderGrid() {
  grid = null
}

export function colliderCount() {
  return count
}
