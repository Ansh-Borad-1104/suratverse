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

## Visuals

The world uses real-time, cinematic rendering (React Three Fiber + three.js +
`@react-three/postprocessing`) to give Surat a Blender-like look. The effects
live across `src/world/` and are wired together in `src/world/World.jsx`:

- **Cascaded / camera-fitted shadows** (`SunLight.jsx`) — a directional sun
  with high-resolution shadow maps (1024–4096 by preset). The shadow camera
  is re-centred on the orbit target every frame so detail stays crisp where
  you're looking. Soft PCF filtering and a tuned bias avoid acne. Buildings,
  bridges and the ground cast/receive shadows.
- **Volumetric clouds** (`Clouds.jsx`) — a sky-dome shader that raymarches a
  3D noise cloud layer above the city, lit by the sun and tinted by the
  time of day. A low-resolution procedural cloud-density texture is projected
  onto the ground along the sun direction so clouds cast slowly moving soft
  shadows on the city.
- **Global illumination (approximate)** — a PMREM environment built from
  `Lightformer`s (no external HDR file) gives all surfaces indirect light,
  plus a hemisphere light for ground bounce. N8AO adds contact shadows in
  alleys between buildings.
- **Bloom & post-processing** (`PostFX.jsx`) — bloom on bright water
  reflections and sunlit edges, ACES Filmic tone mapping, a cinematic
  vignette, subtle color grading, and SMAA anti-aliasing.
- **Particles** (`Particles.jsx`) — GPU-point dust/pollen drifting near the
  ground, instanced birds flying over the river, and rising rooftop smoke.
  All use points/instancing, not thousands of meshes.
- **Animated water** (`Water.jsx`) — the Tapi uses a custom shader with
  vertex waves, a procedural normal map, Fresnel sky reflection and a sun
  glint.

### Quality presets

A small panel (top-left of the screen, `src/hud/SettingsPanel.jsx`) lets you
switch between three presets defined in `src/store/settings.js`. Switching
applies immediately to shadows, clouds, AO, bloom and anti-aliasing:

| Preset  | Shadow map | Clouds | N8AO        | Bloom | SMAA | DPR    |
| ------- | ---------- | ------ | ----------- | ----- | ---- | ------ |
| **low** | 1024       | coarse | off         | off   | off  | 1–1   |
| **medium** | 2048   | medium | performance | on    | on   | 1–2   |
| **high** | 4096      | fine   | high        | on    | on   | 1–2   |

The panel also has a **time-of-day** slider (sunrise → noon → sunset) that
drives the sun, cloud coloring and water glint for cinematic lighting.

> Note: SSGI / baked lightmaps are not wired — this version of
> `postprocessing` (v6) has no SSGI pass. N8AO covers the ambient-occlusion /
> indirect-light role.

## Project structure

```
src/
├── components/   # Reusable UI / 3D components
├── world/        # World scene (sky, clouds, sun, water, particles, map, postfx)
│   ├── SuratMap.jsx   # OSM map (ground, river, roads, buildings, landmarks)
│   ├── Clouds.jsx      # Volumetric cloud sky + ground cloud shadows
│   ├── SunLight.jsx    # Directional sun with camera-fitted shadow maps
│   ├── Water.jsx       # Animated reflective water shader
│   ├── Particles.jsx   # Dust, birds, smoke
│   └── PostFX.jsx      # Bloom, N8AO, vignette, tone mapping, AA
├── player/       # Player / camera controls
├── store/        # Global state (zustand): quality presets
├── hud/          # Heads-up display elements (settings panel)
└── agents/       # AI agents that live in the world
```

## Tech stack

- React + Vite
- three.js via React Three Fiber (`@react-three/fiber`, `@react-three/drei`)
- Post-processing / cinematic effects via `@react-three/postprocessing` and `postprocessing`
- Physics via `@react-three/rapier`
- State via `zustand`
