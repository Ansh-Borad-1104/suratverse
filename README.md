# SuratVerse

An open-world 3D game of Surat, India, built with React. Only AI agents live and move in this world.

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or later)
- npm (comes with Node.js)

### Setup and run

```bash
# Install dependencies
npm install

# Start the dev server
npm run dev
```

Then open the local URL shown in your terminal (usually <http://localhost:5173>) in your browser.

### Other scripts

```bash
# Build for production
npm run build

# Preview the production build
npm run preview
```

## World

The world is a real 3D map of Surat built from **OpenStreetMap** data, rendered by `src/world/SuratMap.jsx` and assembled in `src/world/World.jsx`:

- **Ground** — a large muted-green plane.
- **Tapi River** — water polygons plus a centerline strip, splitting the city into north and south.
- **Roads** — flat strips for motorway / trunk / primary / secondary / tertiary roads.
- **Bridges** — raised strips over the river.
- **Buildings** — extruded footprints from OSM, merged into one geometry for performance.
- **Landmarks** — marked points with labels: Surat Castle, Dutch Garden, Sarthana Nature Park, Dumas Beach, ISKCON Temple.
- **Player camera** (`src/player/PlayerCamera.jsx`) — orbit camera: drag to orbit, scroll to zoom, right-drag to pan.

Map data is stored at `public/data/surat.json` (local meters, centered on the city center). An attribution overlay credits OpenStreetMap contributors.

### Regenerating the map data

The map data is generated from OpenStreetMap via the Overpass API. To regenerate `public/data/surat.json`:

```bash
# Run from the project root. Requires Node 18+ (uses global fetch) and
# internet access to the Overpass API.
node scripts/fetch-surat-osm.js
```

This queries the Overpass API for Surat's bounding box (south 21.10, west 72.74, north 21.27, east 72.92), converts coordinates to local meters, simplifies geometry, drops tiny buildings, and writes `public/data/surat.json`. A running log is written to `public/data/fetch.log`.

There is also a GitHub Actions workflow (`.github/workflows/fetch-osm.yml`) that regenerates and commits the data on push to this branch, but you can also run the script locally and commit the result.

No agents, physics, or HUD yet — those come in later steps.

## Project structure

```
src/
├── components/   # Reusable UI / 3D components
├── world/        # World scene (sky, ground, river, buildings...)
├── player/       # Player / camera controls
├── store/        # Global state (zustand)
├── hud/          # Heads-up display elements
└── agents/       # AI agents that live in the world
```

## Tech stack

- React + Vite
- three.js via React Three Fiber (`@react-three/fiber`, `@react-three/drei`)
- Physics via `@react-three/rapier`
- State via `zustand`
