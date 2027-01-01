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

The base Surat world lives in `src/world/`:

- **Tapi River** (`River.jsx`) — a curved water strip running east-west that splits the city into north and south.
- **Bridges** (`Bridges.jsx`) — three simple bridges (west, centre, east) crossing the river.
- **Districts** (`Districts.jsx`) — flat ground with two districts: **Athwa** on the north side and **Adajan** on the south side.
- **Buildings** (`Buildings.jsx`) — ~180 low-poly box buildings placed in clusters for each district, drawn with instancing for performance.
- **Player camera** (`src/player/PlayerCamera.jsx`) — orbit camera: drag to orbit, scroll to zoom, right-drag to pan.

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
