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
  shader: three scales of procedural wave normals (chop, swell, drift),
  Schlick Fresnel (F0 = 0.02) against the sky gradient, ripple shading and a
  two-lobed sun glint, so the river reads as water rather than painted blue.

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

> Note: screen-space GI is not available in this version of
> `postprocessing` (v6) — there is no SSGI/SSAO-GI pass. On the **high** preset
> the indirect-lighting role is filled by a spherical-harmonics light probe
> (`SkyLightProbe` in `World.jsx`) built from the sky and ground-bounce colours,
> plus N8AO for screen-space contact occlusion.

## Realistic world

Everything below is what makes the current build look like a city rather than a
blockout: procedural geometry, PBR materials, cinematic lighting, post, real
gravity, and the presets that scale all of it.

### Geometry

- **Buildings** (`src/world/buildings.js`). 13 803 OSM footprints are extruded
  with a chamfered profile: every edge is bevelled (0.24–0.40 m), corners are
  rounded off, and walls get a slight bulge so facades are never flat planes.
  Heights, setbacks (42 % of footprints), roof shapes (34 % parapets, 28 %
  hipped), plinth courses, cornices, parapet copings and rooftop water tanks are
  all seeded per building, so no two blocks are identical. Near buildings keep
  full detail (722 k verts), distant ones use a reduced profile (646 k verts),
  merged into two draw calls per style with material groups preserved
  (walls / roofs / trim / windows).
- **Terrain** (`src/world/terrain.js`). A 40 × 40 km height field (96/160/256
  segments by preset) with fbm undulation, a carved river channel, sloped banks
  (`BANK_WIDTH 14` m) and a smooth water line — no flat plane anywhere.
- **Trees** (`src/world/Vegetation.jsx`). Not cones or spheres: a five-ring
  tapered trunk with a lean, fanning tapered branches, and a canopy of
  noise-deformed icosphere clusters at the branch tips, all merged into one
  geometry with bark and leaf material groups. Two LOD layers split at 1 100 m,
  per-tree scale/rotation, per-instance canopy tint, and wind sway in the frame
  loop.
- **Ground cover**. Beyond the mapped trees, a foreground scrub layer scatters
  noise-deformed bush and rock clusters across the river bank (instanced, per
  instance tint and non-uniform scale) so the opening shot has organic detail
  and dappled shadows instead of an empty plane.
- **Rocks / details**. River banks are a separate damp-silt material, bridges
  are extruded decks with railings, and rooftops carry tanks and AC boxes.

### PBR materials and textures

Every surface uses a full PBR set — albedo, normal, roughness, metalness and AO
— attached by quality level in `src/world/materials.js` (`envMapIntensity` is
tuned per material: metal 1.4, asphalt 0.9, brick 0.75, foliage 0.6 …).

**Where the textures come from.** The CC0 libraries below could not be reached
from the build sandbox (all asset CDNs returned connection failures), so the 34
maps in `public/textures/` are generated procedurally by
`scripts/make-textures.js` — tileable, seamless, and authored to the same tiling
and value conventions as the CC0 originals, so a real scan can be dropped in
later without touching material code. These are the intended CC0 counterparts:

| Material | Maps | CC0 counterpart (Poly Haven / ambientCG) | License |
| --- | --- | --- | --- |
| Brick walls (old city) | `brick_color/normal/rough/ao` | ambientCG *Bricks075A*, Poly Haven *red_brick* | CC0 |
| Plaster / painted concrete (Athwa, Adajan) | `plaster_*` | ambientCG *PaintedPlaster017*, Poly Haven *painted_plaster_wall* | CC0 |
| Roof tiles / concrete roofs | `roof_*` | ambientCG *RoofingTiles013A*, Poly Haven *roof_tiles* | CC0 |
| Asphalt roads | `asphalt_*` | ambientCG *Asphalt026C*, Poly Haven *asphalt* | CC0 |
| Concrete (kerbs, bridges) | `concrete_*` | ambientCG *Concrete034*, Poly Haven *concrete_wall* | CC0 |
| Dry earth / ground | `earth_*` | ambientCG *Ground068*, Poly Haven *brown_mud_leaves* | CC0 |
| Grass | `grass_color/normal/rough` | ambientCG *Grass004*, Poly Haven *grass_medium* | CC0 |
| Tree bark | `bark_*` | ambientCG *Bark012*, Poly Haven *bark_brown* | CC0 |
| Foliage | `leaf_*` | ambientCG *Leaves015*, Poly Haven *leaves* | CC0 |
| Metal (tanks, railings) | `metal_*` | ambientCG *Metal032*, Poly Haven *metal_plate* | CC0 |
| Window grid (emissive + normal) | `window_emissive/normal` | Poly Haven *window_panel* / ambientCG *Facade006* | CC0 |

All CC0 assets from Poly Haven and ambientCG are released into the public domain
(no attribution required); the table is kept so the intended sourcing is
documented.

Regeneration:

```bash
# 1024 px set (34 maps, ~21 MB) — used by the low/medium presets
node scripts/make-textures.js

# adds 2048 px albedos in public/textures/2k for the high preset
node scripts/make-textures.js --hi
```

The high preset loads the 2K albedos when present and silently falls back to the
1K set when they are not, so the tree never depends on the extra ~47 MB.

Weathering is baked into the maps — brick soot streaks, faded paint patches,
rust runs on metal, oil and crack streaks in asphalt, dry patches in grass — and
the roughness/AO maps carry the same grime so highlights break up instead of
reading as plastic.

### Lighting

- A real solar arc (`sunDirection` in `Clouds.jsx`): sunrise in the east, 64°
  peak, sunset in the west. The default view opens at late morning (~40° sun),
  which gives long raking shadows instead of flat noon light.
- **Two-cascade shadows** (`SunLight.jsx`): a tight ~500 m frustum re-centred in
  front of the camera for crisp contact shadows on props, trees and the bank,
  plus a ~5 km frustum fitted to the view target so the city blocks shadow each
  other, the streets and the river. The two lights split the sun irradiance
  50/50, so an unshadowed surface still receives exactly one sun. Map size,
  bias and normal bias come from the preset.
- Image-based lighting from a procedural `Lightformer` environment (sky dome +
  ground bounce + sun card), a hemisphere fill, and a spherical-harmonics light
  probe on the high preset.
- The sky dome renders a gradient, a haze band and a moving cloud deck
  (domain-warped procedural noise projected onto a virtual cloud plane).
- Distance fog (`500 → 11 000 m`, matched to the horizon colour) provides
  aerial perspective so the far city fades into haze.

### Post-processing (`PostFX.jsx`, `@react-three/postprocessing`)

ACES Filmic tone mapping on every frame (tuned exposure), bloom only above a
1.35 luminance threshold so just water glints and lit windows glow, N8AO contact
shadows in alleys and under trees, SMAA, a cinematic vignette and a subtle
brightness/contrast/hue grade that stays inside the valid range.

**Depth of field, film grain and chromatic aberration are Visuals-panel toggles
and are off by default** — the app opens clean and they are opt-in per shot.

### Physics (`src/world/Physics.jsx`, Rapier)

- One `<Physics>` world with real gravity `[0, -9.81, 0]` and a fixed
  `1/60 s` timestep with interpolation.
- Ground is a trimesh collider built from the terrain height field
  (`makeTerrainColliderMesh`, 9 km / 110 segments around the start point); every
  building inside 2 600 m of the camera start is a solid cuboid collider
  (2 297 of them), so roads, banks and walls are all solid.
- A visible gravity test: six wooden crates (1.3–2.3 m, `#b98a54`) and four
  balls drop 12 m behind the camera start, bounce and come to rest on the bank.
  They rest at y ≈ 2.0–2.2 m in the opening shot, which is the proof gravity and
  the ground collider are working.
- `TestProps`, `TerrainCollider` and `BuildingColliders` are exported along with
  a documented mount point, so the player and the agents can be moved onto the
  same physics world later without a rewrite. The panel's **Physics** toggle
  pauses/resumes the whole simulation.

### Quality presets (`src/store/settings.js`)

| | **low** | **medium** (default) | **high** |
| --- | --- | --- | --- |
| Textures | 1K albedo only | 1K albedo + normal + roughness | 2K albedo + full N/R/AO |
| Terrain segments | 96 | 160 | 256 |
| Buildings detailed within | 1.2 km | 2.6 km | 4.2 km |
| Shadow map | 1024, 420 m near cascade | 2048, 620 m | 4096, 900 m |
| Cloud steps | 10 | 16 | 26 |
| AO (N8AO) | off | on (medium quality) | on (high quality) |
| GI | off | off | SH light probe |
| God rays | off | off | on |
| Bloom / SMAA | off / off | on / on | on / on |
| DoF / grain / CA | off | off (toggles) | off (toggles) |
| Trees / grass | 2 500 / 1 200 | 5 000 / 2 200 | 9 000 / 4 000 |
| DPR | 1 | 1–2 | 1–2 |

Performance work: instancing for all trees, grass, scrub, rooftop props and
particles; geometry merged per style so the whole city is a handful of draw
calls; a two-level building LOD plus a two-level tree LOD; textures gated per
preset; a camera-fitted shadow cascade so shadow resolution is spent where the
player is looking. Medium runs smoothly on a typical integrated-graphics laptop.

## Gameplay

SuratVerse is drivable. You start on foot on Cooper Street beside Surat Castle,
with a bike and a car parked on the shoulder a few metres away. Everything
below runs in the same Rapier world as the terrain and the buildings, so the
vehicles collide with the city like the walking player does.

### Controls

| Key | On foot | In a bike / car |
| --- | --- | --- |
| `W` `A` `S` `D` / arrows | walk (camera-relative) | throttle · steer left · brake/reverse · steer right |
| `Shift` | run | full throttle |
| `Space` | — | brake |
| `1` | get off the current vehicle | — |
| `2` | get on the **bike** | switch to the bike |
| `3` | get on the **car** | switch to the car |
| `F` | enter the nearest vehicle (within 6.5 m) | get out next to it |
| mouse drag / wheel | orbit · pan · zoom — always available | same |

The camera trails whatever you are controlling: the orbit **target** glides to
the player or the active vehicle with smooth damping while your chosen orbit
angle and zoom are preserved, so you can look around (or zoom out to the whole
city) mid-drive without the camera snapping back. Orbit is clamped above the
horizon and above the terrain so low angles never clip into the river bank.

The lower-left HUD shows the current mode, speed (km/h), the speed limit, the
wanted level (★), the offence count and whether the police are clear, have
spotted you, or are pursuing. When you are on foot next to a vehicle it prompts
`F`.

### Vehicles — `src/player/Vehicles.jsx`

Two drivable vehicles on an arcade-but-weighted model: a longitudinal model
(throttle → acceleration → drag and rolling resistance → braking), a lateral
model (steering rate scaled by speed), and a critically damped suspension
spring that gives the body its bounce, pitch under braking and squat under
throttle.

| | top speed | accel | steering | character |
| --- | --- | --- | --- | --- |
| **Bike** | 34 m/s (122 km/h) | 9.5 m/s² | 2.6 rad/s | light, quick to turn, leans up to ~30° into corners |
| **Car** | 40 m/s (144 km/h) | 7.5 m/s² | 1.45 rad/s | heavier, stabler at speed, weight transfer on the nose |

Both are kinematic Rapier bodies with a cuboid collider, so they slide along
building walls instead of clipping through them, follow the terrain height
field, and bog down if you drive into the Tapi.

### Traffic signals — `src/world/TrafficSignals.jsx`

Signals are placed at the 18 busiest crossings of major roads within 1.5 km of
the start, taken from the OSM road network (`src/game/roadnet.js` clusters
polyline crossings into junctions). Each one is a pole on the verge — not in the
middle of the crossing — with a 2.5 m head facing the road. The cycle is fixed
and identical everywhere, with a per-signal offset so a street of junctions
flows instead of all turning red together:

```
green 9 s  →  amber 2.5 s  →  red 9 s  →  repeat   (2.6 s offset per signal)
```

The lamps are unlit, per-instance-coloured spheres, so a red light reads as a
red dot from 150 m down the street instead of being washed out by the sun. All
of the poles, heads and lamp triples are three instanced meshes — the whole
signal network is a handful of draw calls.

**AI traffic** (14 cars, `MAX_AI_TRAFFIC`) drives the same lane data, keeps to
the left, and eases to a stop for red and amber signals ahead of it. Cars more
than 1.2 km from the player are frozen and scaled away, and the whole fleet is
one instanced mesh.

### Police — `src/agents/Police.jsx`

Five patrol cars (`MAX_POLICE`) spawn on the major roads nearest the start and
drive lane by lane, flashing their beacons. Traffic offences are detected in the
vehicle loop and pushed to the police through a queue:

- **Speeding** — over 12 m/s (43 km/h).
- **Running a red light** — crossing a signal that is red.
- **Wrong side** — facing against the flow on a two-way street.

An officer within 900 m witnesses the offence: the wanted level rises (`+0.45`
speeding, `+0.8` red light, `+0.55` wrong side, capped at 5★), the offence count
goes up, and the HUD shows a red warning banner. After **3.5 s** of the player
staying spotted, every officer within 1.4 km joins the pursuit. They drive
straight at you at 27 m/s and stop ~9 m away — no ramming, no shooting. If you
get more than 650 m away and stay there for **9 s**, they give up, return to
patrol, and the wanted level decays (0.015★/s while pursued, 0.075★/s once
clear) until it hits zero.

### Area labels — `src/hud/AreaLabels.jsx`

District and landmark names are drawn as a DOM overlay above the 3D scene:
Old City, Athwa, Adajan, Vesu and Piplod from their real centres, plus Surat
Castle, Dutch Garden, Sarthana Nature Park, Dumas Beach and ISKCON Temple from
the OSM landmark data. Each frame the anchor is projected through the render
camera; labels fade in as you come within 1.6 km, fade out between 2.4 km and
3.2 km, hide when behind the camera, and the nearest labels claim their space
first so text never overlaps. Toggle them under **Visuals → Area labels**.

### Shared state and adding agents — `src/store/game.js`

One zustand store holds the HUD state (`mode`, `wanted`, `offenses`, `chase`,
`spotted`, `warning`) and a mutable `runtime` object holds the per-frame data
(`playerPos`, `speed`, `vehiclePos`, `signals`, `police`, `traffic`,
`offenceQueue`). Agents read and write `runtime` at frame rate and only push to
the store when something the HUD shows changes, so a 60 fps drive never
re-renders the React tree. A new agent only needs to: read `runtime.playerPos`,
write its own record into `runtime`, and (if it is a law-enforcement agent)
consume `runtime.offenceQueue`. Per-frame allocations are avoided with
module-level scratch vectors, and the police and traffic fleets are capped and
distance-culled.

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
│   ├── buildings.js       # Beveled, procedurally varied building geometry + colliders
│   ├── terrain.js         # Height field, river carving, terrain + collider meshes
│   ├── Physics.jsx        # Rapier world: gravity, colliders, falling test props
│   ├── SunLight.jsx       # Two-cascade directional sun
│   ├── sunDisc.js         # Sun billboard handle for the god-ray pass
│   ├── Particles.jsx      # Dust, birds, smoke
│   ├── TrafficSignals.jsx # Signalised junctions (instanced) + AI traffic
│   └── PostFX.jsx         # Bloom, N8AO, DoF, grain, CA, vignette, tone mapping, AA
├── player/       # Player, drivable vehicles and the follow camera
│   ├── PlayerController.jsx # Walking, vehicle enter/exit, input
│   ├── Vehicles.jsx         # Bike and car: drive model, meshes, offences
│   └── PlayerCamera.jsx     # Orbit camera that trails the player/vehicle
├── store/        # Global state (zustand): quality presets, settings, game state
│   ├── game.js          # Mode, speed, wanted level, offences + frame `runtime`
│   ├── settings.js      # Quality presets and visual toggles
│   └── world.js         # World readiness, colliders, water level
├── hud/          # Heads-up display
│   ├── SettingsPanel.jsx    # Visuals panel (quality, effects, area labels)
│   ├── GameHUD.jsx          # Speed, vehicle, wanted level, offences
│   └── AreaLabels.jsx       # District / landmark labels
├── game/         # Gameplay systems shared by modules
│   ├── roadnet.js       # Road network, lanes, intersections, nearest road
│   ├── collide.js       # Building collider grid + move resolution
│   └── worldData.js     # Cached city data + road network loading
└── agents/       # AI agents that live in the world
    └── Police.jsx       # Patrol cars, witnessing, pursuit, wanted level
```

## Tech stack

- React + Vite
- three.js via React Three Fiber (`@react-three/fiber`, `@react-three/drei`)
- Post-processing / cinematic effects via `@react-three/postprocessing` and `postprocessing`
- Physics via `@react-three/rapier`
- State via `zustand`
