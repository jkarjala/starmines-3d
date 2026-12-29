# Hunter Geometry Test Page (`test.html`)

## Goal

Create a single stand-alone `test.html` at the repo root that renders 5 geometry
variations of each hunter type (10 models total) with Three.js, so the
silhouettes can be compared side by side before any in-game model is changed.
Skirmishers are ball-like; lancers are UFO/saucer-like. Each row mixes spiked
and unspiked variants. Mouse orbit camera (drag / wheel / pan).

## Context (verified in code)

- Hunter kinds: `skirmisher` (orange `0xff8800`, radius 1.4) and `lancer`
  (magenta `0xff00ff`, radius 1.7) — `src/sim/config.ts:133-134`,
  `src/render/enemies.ts:28-29`.
- Current in-game model for both kinds: dark translucent octahedron hull +
  neon edges + 6 axis spike cones — `src/render/enemies.ts:42-81`.
- Mine spike recipe to mirror: `ConeGeometry(radius * 0.18, radius * 0.7, 6)`,
  translated `0, height/2 + radius * 0.55, 0`, oriented with
  `setFromUnitVectors(up, dir)` — `src/render/mines.ts:31-42`.
- Forward axis is `-Z` (`FORWARD` in `src/sim/enemies.ts:82`); saucer discs
  therefore lie in the XY plane with their axis along Z.
- Three.js version to pin: `^0.170.0` (`package.json:13`).

## Decisions (resolved with user)

1. **Loading:** CDN import map, `three@0.170.0` from unpkg, plus the
   `three/addons/` path. No build step; works opened directly or via any
   static server. Requires internet.
2. **Layout:** 2×5 grid, all 10 visible. Skirmishers top row, lancers bottom
   row, 5 columns left to right.
3. **Numbering:** `S1`–`S5` (skirmishers) and `L1`–`L5` (lancers), shown as a
   label below each model, so variants can be referenced in follow-ups.
4. **Style:** match the game neon style — dark translucent hull
   (`0x1a051a`, opacity 0.55, `DoubleSide`, `depthWrite: false`), neon
   `EdgesGeometry` outline, neon spike cones, `renderOrder` 0 for hull,
   1 for edges/spikes (`src/render/enemies.ts:43-55`).
5. **Camera:** `OrbitControls` addon — left-drag orbit, wheel zoom,
   right-drag pan, damping enabled.
6. **Animation:** slow tumble, fixed deterministic axis/speed per variant
   (derived from the variant index, no runtime `Math.random`).

## Implementation

Single file `test.html` at repo root: inline CSS + one
`<script type="module">`. No changes to `src/`, `ARCHITECTURE.md`, or
`README.md` (stand-alone visual aid, not a game system).

### Structure

- Import map: `"three"` → `https://unpkg.com/three@0.170.0/build/three.module.js`,
  `"three/addons/"` → `https://unpkg.com/three@0.170.0/examples/jsm/`.
- Scene: dark background (`0x050510`), subtle `GridHelper` (size 48,
  divisions 24, dim colors) at `y = -9.5`.
- Camera: `PerspectiveCamera` fov 50, position `(0, 2, 30)`,
  `controls.target = (0, 0, 0)`, `enableDamping = true`.
- Shared helpers:
  - `makeHullMaterial()`, `makeEdgeMaterial(color)`, `makeSpikeMaterial(color)`.
  - `addSpikes(group, radius, color, dirs)` — builds one shared
    `ConeGeometry(radius * 0.18, radius * 0.7, 6)` translated as in
    `src/render/mines.ts:31-32`, one mesh per direction, quaternion from
    `setFromUnitVectors(up, normalizedDir)`.
  - `addEdges(group, geometry, color)` — `LineSegments(EdgesGeometry(geometry, 1))`.
- Render loop: `requestAnimationFrame`, delta from `THREE.Clock` clamped to
  `0.05` s (mirrors the game's frame clamp). Each model group tumbles via
  `group.rotateOnAxis(axis, speed * dt)` with a precomputed normalized axis
  and speed `0.3 + 0.05 * index` rad/s. Preallocate one scratch `Vector3`
  for label projection; no per-frame allocations.
- Labels: one absolutely-positioned `<div>` per model in a `#labels`
  overlay (`pointer-events: none`). Each frame, project
  `model.position + (0, -3.4, 0)` with `Vector3.project(camera)` and set
  `transform: translate(-50%, -50%) translate(x px, y px)`; hide the label
  when the projected point is behind the camera (`z > 1`).
- Resize handler updates camera aspect and renderer size.

### Variant specs (built at full in-game radius; forward = -Z)

Skirmishers — orange `0xff8800`, radius 1.4:

| # | Variant | Construction |
|---|---------|--------------|
| S1 | Smooth sphere, no spikes | `SphereGeometry(1.4, 32, 24)` hull + wireframe overlay mesh (same geometry, `wireframe: true` neon material — `EdgesGeometry` yields almost no edges on a smooth sphere) |
| S2 | Icosahedron, 12 spikes | `IcosahedronGeometry(1.4, 0)` + spikes on the 12 icosahedron vertex directions from `src/render/mines.ts:36-40` |
| S3 | Octahedron, 6 spikes | `OctahedronGeometry(1.4, 0)` + spikes on the 6 axis directions from `src/render/enemies.ts:57-59` (current in-game model) |
| S4 | Faceted sphere, no spikes | `IcosahedronGeometry(1.4, 1)` + edges |
| S5 | Sphere, 8 spikes | `SphereGeometry(1.4, 24, 18)` + spikes on the 8 cube-corner directions `(±1, ±1, ±1)` normalized |

Lancars — magenta `0xff00ff`, radius 1.7, disc plane XY, axis Z:

| # | Variant | Construction |
|---|---------|--------------|
| L1 | Flat disc, no spikes | `CylinderGeometry(1.7, 1.7, 0.35, 32)` rotated X by 90° so its axis lies along Z |
| L2 | Lathe saucer, no spikes | `LatheGeometry` profile (x ≥ 0, ordered from bottom center out to rim then up to a central dome, max radius 1.7, dome height ~0.7) rotated X by 90°; edges via `EdgesGeometry` |
| L3 | Disc + dome + rim spikes | Thin disc (`CylinderGeometry(1.7, 1.7, 0.3, 32)`, axis Z) + flattened sphere dome (radius 0.8, z-scale 0.5) on the front (-Z) face + 12 spikes radial in the XY plane at the rim |
| L4 | Torus rim + disc + dome, no spikes | `TorusGeometry(1.55, 0.18, 12, 40)` (default lies in XY, axis Z) + thin disc + dome as in L3 |
| L5 | Double saucer, spiked | Two thin discs offset ±0.45 along Z (radii 1.7 and 1.3) + central hub cylinder + 1 spike along -Z, 1 along +Z, and 8 rim spikes on the outer disc |

### Placement

- Columns: `x ∈ {-16, -8, 0, 8, 16}` (S1/L1 at x = -16 … S5/L5 at x = 16).
- Rows: skirmishers `y = 6`, lancers `y = -6`, all `z = 0`.
- Each model is a `THREE.Group` added to the scene at its grid position;
  geometry is built centered on the group origin.

## Validation

- Open `test.html` directly in a browser (or via any static server).
- Confirm: all 10 models visible; labels `S1`–`S5` / `L1`–`L5` sit below
  their models and track when orbiting; left-drag orbits, wheel zooms,
  right-drag pans; models tumble slowly; window resize does not break the
  view; no console errors.
- Confirm spike presence/absence matches the tables above (S2, S3, S5, L3,
  L5 spiked; S1, S4, L1, L2, L4 unspiked).
- `npm test` / `npm run typecheck` / `npm run build` are **not** applicable:
  the file is not imported by the app and has no TypeScript.

## Out of scope / risks

- No in-game model changes, no `src/render/enemies.ts` edits, no docs updates.
- CDN dependency: page is blank without internet (accepted).
- `EdgesGeometry` on the lathe profile (L2) may produce sparse edges if the
  profile is too smooth — if so, fall back to a wireframe overlay as in S1.
