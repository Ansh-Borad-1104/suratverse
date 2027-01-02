// worldData.js — one cached load of the OSM city data for gameplay modules.
//
// SuratMap builds the visible city from /data/surat.json; the gameplay systems
// (traffic, police, area labels) need the same road/landmark geometry. Fetching
// it once and sharing the promise keeps that cheap and keeps the modules
// independent of each other.
//
// `ensureRoadNet()` additionally builds the road network (src/game/roadnet.js)
// around the player's start point the first time it is asked for.

import { buildRoadNet } from './roadnet.js'
import { START } from '../store/game.js'

let dataPromise = null

export function loadCityData() {
  if (!dataPromise) {
    dataPromise = fetch('/data/surat.json')
      .then((res) => res.json())
      .catch((err) => {
        console.error('Failed to load surat.json for gameplay', err)
        return null
      })
  }
  return dataPromise
}

let netPromise = null

export function ensureRoadNet(radius = 2600) {
  if (!netPromise) {
    netPromise = loadCityData().then((data) => {
      if (!data) return null
      return buildRoadNet(data.layers.roads, START, radius)
    })
  }
  return netPromise
}
