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
