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

- **Ground** — dry tan / olive land. A dedicated procedural earth albedo (normal + roughness) tiled at ~50 m, so the land between buildings reads as compacted earth rather than a grey slab.
- **Tapi River** — 22 OSM water centrelines plus 33 water polygons. Each centreline is classified from its surroundings (`classifyWaterLine`): lines with a wide building-free corridor become rivers (up to 190 m wide, e.g. the Tapi) and anything tighter becomes a canal (~56 m). Water is buffered as triangle strips (`riverStrip`) — buffering a curvy centreline into a ring and running earcut on it produced empty geometry — and sits **below** the land (water at y = 0.35, banks sloping down 2.2 m), with sloped earth banks, Fresnel sky reflection, ripple normals and a sun glint.
- **Roads** — asphalt strips with real per-class widths: motorway 18 m, trunk 15 m, primary 12 m, secondary 9 m, tertiary 6.5 m, links 5–6 m. Motorways, trunks, primaries and secondaries get dashed white lane markings (`makeLaneTexture`, occlusion-free overlay at y = 0.14).
- **Bridges** — raised concrete strips over the river (139 of them).
- **Buildings** — all **13,803** OSM footprints are extruded (no area filter at render time). Heights use the OSM `height` tag where present and a 3.6 m-per-storey estimate otherwise (2–6 storeys, +35 % within 900 m of the river, so the riverside old city is taller and denser). Facades are split into five tints (brick / ochre / sand / cool / rose) with a punched window grid in the albedo, tiled roofs, and instanced rooftop water tanks and AC units.
- **Land use** — parks, gardens and open fields come from `src/world/landuse.js`. `surat.json` predates the `landuse` query, so the app falls back to parks derived from the real OSM landmark coordinates (Sarthana Nature Park, Dutch Garden) plus open-field patches on building-free grid cells. Every fallback polygon is flagged `approximate: true`; re-running the fetch script (which now queries `leisure=park|garden|nature_reserve` and `landuse=grass|meadow|farmland|forest`) replaces them with exact OSM polygons. Parks are green, fields a drier olive.
- **Vegetation** — instanced trees with wind sway and distance LOD along river banks (three rows), major roads and inside parks, plus instanced grass. Density: 2,500 / 5,000 / 9,000 trees and 1,200 / 2,200 / 4,000 grass tufts for the low / medium / high presets.
- **Landmarks** — marked points with labels: Surat Castle, Dutch Garden, Sarthana Nature Park, Dumas Beach, ISKCON Temple (`*` marks an approximate position).
- **Atmosphere** — light haze only near the horizon (fog 7 km → 24 km); the cloud-shadow plane sits just above the ground plane so it no longer darkens the water.
- **Player camera** (`src/player/PlayerCamera.jsx`) — orbit camera starting 42 m above the Tapi, just off the west bank, looking across the water at the riverside old city. Drag to orbit, scroll to zoom, right-drag to pan.

Map data is stored at `public/data/surat.json` (local meters, centered on the city center): **13,803 buildings, 3,651 roads, 55 water features (33 polygons + 22 centrelines), 139 bridges and 5 landmarks**, of which 6,999 buildings lie within 900 m of the river. An attribution overlay credits OpenStreetMap contributors.

### Regenerating the map data

The map data is generated from OpenStreetMap via the Overpass API. To regenerate `public/data/surat.json`:

```bash
# Run from the project root. Requires Node 18+ (uses global fetch) and
# internet access to the Overpass API.
node scripts/fetch-surat-osm.js
```

This queries the Overpass API for Surat's bounding box (south 21.10, west 72.74, north 21.27, east 72.92) — water (rivers, riverbanks, lakes), bridges, roads, buildings, land use (parks, gardens, meadows, farmland, forest) and landmarks — converts coordinates to local meters, simplifies geometry, drops tiny buildings, and writes `public/data/surat.json`. A running log is written to `public/data/fetch.log`.

There is also a GitHub Actions workflow (`.github/workflows/fetch-osm.yml`) that regenerates and commits the data on push to this branch, but you can also run the script locally and commit the result.

### Regenerating the textures

All PBR textures are **procedurally generated** (CC0, no external image assets) by
`scripts/make-textures.js`, a Node script with a built-in PNG encoder. To
regenerate them (default 512px, `--res 1024` for higher resolution):

```bash
node scripts/make-textures.js          # 512px
node scripts/make-textures.js --res 1024
```

It writes 34 PNG maps to `public/textures/`: asphalt, concrete, earth, brick,
plaster, roof, metal (color + normal + roughness), AO maps, a window
emissive/normal grid, grass, leaf (RGBA alpha blobs) and bark.

No agents, physics, or HUD yet — those come in later steps.

## Visuals

The world uses real-time, physically based, cinematic rendering (React Three
Fiber + three.js + `@react-three/postprocessing`) to give Surat a realistic,
Blender-like look. The effects live across `src/world/` and are wired together
in `src/world/World.jsx`:

- **PBR materials** (`materials.js`) — a texture-based material library built
  from the procedural textures. World-space UVs are generated in **meters** so
  tiles repeat at correct scale (windows ~3 m apart, roof tiles ~5 m). Maps
  are gated by texture quality: low = albedo only, medium = + normal +
  roughness, high = + AO. Brick / plaster walls get a glowing window grid.
- **Cascaded / camera-fitted shadows** (`SunLight.jsx`) — a directional sun
  with high-resolution shadow maps (1024–4096 by preset). The shadow camera
  is re-centred on the orbit target every frame so detail stays crisp where
  you're looking. Soft PCF filtering and a tuned bias avoid acne. Buildings,
  bridges, trees and the ground cast/receive shadows.
- **Volumetric clouds** (`Clouds.jsx`) — a sky-dome shader that raymarches a
  3D noise cloud layer above the city, lit by the sun and tinted by the
  time of day. A low-resolution procedural cloud-density texture is projected
  onto the ground along the sun direction so clouds cast slowly moving soft
  shadows on the city.
- **HDRI image-based lighting** — on the **high** preset, a drei `Environment`
  preset (Poly Haven, CC0 HDRIs such as `venice_sunset_1k.hdr` /
  `potsdamer_platz_1k.hdr`) provides true global illumination, picked by the
  time of day. Lower presets fall back to a lightweight `Lightformer`
  environment. All `meshStandardMaterial` surfaces receive this indirect light.
- **Vegetation** (`Vegetation.jsx`) — instanced trees (bark trunk + leafy
  foliage) with per-instance wind sway and two LOD levels (detailed cone
  foliage near the camera, simple icosahedron far away), plus instanced grass
  tufts. Density is driven by the `treeCount` / `grassCount` preset fields.
- **Bloom & post-processing** (`PostFX.jsx`) — bloom on bright water
  reflections and sunlit edges, N8AO contact shadows in alleys, depth of
  field, film grain, chromatic aberration, ACES Filmic tone mapping, a
  cinematic vignette, subtle color grading, and SMAA anti-aliasing.
- **Particles** (`Particles.jsx`) — GPU-point dust/pollen drifting near the
  ground, instanced birds flying over the river, and rising rooftop smoke.
  All use points/instancing, not thousands of meshes.
- **Animated water** (`Water.jsx`) — the Tapi and its canals use a custom
  shader: a procedural normal map at two scales for ripples, Fresnel sky
  reflection (capped so the river keeps its blue-green colour at grazing
  angles), ripple shading and a sun glint.

### Quality presets

A small panel (top-left of the screen, `src/hud/SettingsPanel.jsx`) lets you
switch between three presets defined in `src/store/settings.js`. Switching
applies immediately to textures, shadows, clouds, AO, GI, bloom, DoF, grain,
CA and anti-aliasing:

| Preset    | Textures | Shadow map | Clouds | AO / GI        | DoF / Grain / CA | Bloom | SMAA | DPR |
| --------- | -------- | ---------- | ------ | -------------- | ----------------- | ----- | ---- | --- |
| **low**   | albedo   | 1024       | coarse | off            | off               | off   | off  | 1–1 |
| **medium**| +N/R     | 2048       | medium | AO             | on                | on    | on   | 1–2 |
| **high**  | +AO, HDRI | 4096      | fine   | AO + HDRI GI   | on                | on    | on   | 1–2 |

The panel also has a **time-of-day** slider (sunrise → noon → sunset) that
drives the sun, HDRI selection, cloud coloring and water glint for cinematic
lighting, plus on/off toggles for depth of field, film grain and chromatic
aberration.

> Note: SSGI / baked lightmaps are not wired — this version of
> `postprocessing` (v6) has no SSGI pass. N8AO covers the ambient-occlusion
> role, and the HDRI `Environment` covers indirect lighting.

## Project structure

```
src/
├── components/   # Reusable UI / 3D components
├── world/        # World scene (sky, clouds, sun, water, vegetation, particles, map, postfx)
│   ├── SuratMap.jsx       # OSM map (ground, river, roads, bridges, buildings, landmarks)
│   ├── materials.js       # PBR material library (texture cache + quality gating)
│   ├── Vegetation.jsx     # Instanced trees (wind + LOD) and grass
│   ├── InstancedMesh.jsx  # Reusable instanced-mesh helper (rooftops, grass)
│   ├── Clouds.jsx         # Volumetric cloud sky + ground cloud shadows
│   ├── SunLight.jsx       # Directional sun with camera-fitted shadow maps
│   ├── Water.jsx          # Animated reflective water shader
│   ├── Particles.jsx      # Dust, birds, smoke
│   └── PostFX.jsx         # Bloom, N8AO, DoF, grain, CA, vignette, tone mapping, AA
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
