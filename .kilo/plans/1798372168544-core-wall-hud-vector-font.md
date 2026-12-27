# Core-Wall HUD: Vector Font on All 6 Middle-Box Faces + Opaque Core

## Context

- "Middle box" = the inner core: half-extents ±10, 6 faces `CoreNegX..CorePosZ`
  (`WallFaceId` 6–11) in `src/sim/arena.ts:4-17`, rendered in
  `src/render/arena.ts` (`FACE_DEFS`, size 20). Outer walls (±40) are out of scope.
- HUD today is DOM only: `SCORE` / `WAVE` / `HULL ▮▯` in `#status-bar`
  (`index.html:12-16`, `src/render/hud.ts`, `src/style.css:6-11`), plus
  pause/game-over overlays and a controls hint.
- Core faces are currently transparent: `transparent: true, opacity: 0.12,
  depthWrite: false` (`src/render/arena.ts:66-74`), black base color with
  orange emissive glow `0.15 + proximity*1.5 + flash*2.5` (`arena.ts:116-117`).
  No lights exist in the scene, so emissive is the only face shading.
- No font asset, `FontLoader`, or text library exists (only `three@0.170`).
  Existing renderers use `LineSegments` / `LineBasicMaterial` for neon
  wireframe, and cache last values to avoid per-frame DOM/geometry churn
  (`hud.ts:16-19`).

## Decisions (resolved)

1. **Scope:** `SCORE`, `WAVE`, `HULL` as 3D text on all 6 core faces.
   Remove the DOM `#status-bar`; keep pause/game-over overlays and controls
   hint in DOM (`hud.ts` keeps only overlay toggling).
2. **Vector font:** hand-authored stroke glyphs (polylines → `LineSegments`),
   no asset/fetch/dependency. Hull rendered numerically as `HULL 3/3`
   (block glyphs `▮`/`▯` are not stroke-friendly).
3. **Orientation:** build text in plane-local XY, parented to a group using
   the same `position`/`rotation` as the existing `FACE_DEFS` entry.
   Side faces read upright (world +Y up); floor reads from −Z, ceiling
   from +Z. All rotations are right-handed with the normal pointing out of
   the core, so text is not mirrored when viewed from the corridor.
4. **Opaque core:** `transparent: false, opacity: 1, depthWrite: true`,
   base color stays black, emissive proximity/flash formula unchanged.
   Core grid + border offset +0.05 and HUD text +0.1 along the face normal
   to avoid z-fighting with the now depth-writing plane. Outer walls unchanged.
5. **Structure:** new `src/render/vectorFont.ts` (THREE-free glyph data +
   layout) and `src/render/coreHud.ts` (Three.js wiring). One shared
   `BufferGeometry` per line (SCORE/WAVE/HULL) reused by all 6 faces
   (6 `LineSegments` per line). Rebuild a line's geometry only when its
   value changes (cache last values, mirroring `hud.ts`). Colors match DOM:
   cyan `0x00ffff` for SCORE/WAVE, red `0xff4444` for HULL. Synced every
   frame in `main.ts`, always visible (even unlocked/paused).

## Tasks

1. **`src/render/vectorFont.ts` (new, no Three.js import)**
   - Glyph table for the needed charset only: `S C O R E W A V H U L`,
     digits `0-9`, `/`, space. Each glyph = array of strokes; each stroke =
     array of `[x, y]` points in a unit cell (x: 0–1, y: 0–1).
   - `buildTextSegments(text, glyphHeight, advance): number[]` — flattens
     strokes into segment endpoint pairs, centered horizontally on x=0,
     vertically on y=0. Unknown characters render as a blank advance.
   - Constants: glyph height 2.2 u, advance 1.7 u, line spacing 3.4 u
     (3 lines span ±3.4 u, fits the 20×20 face with margin).

2. **`src/render/vectorFont.test.ts` (new, pure — no WebGL)**
   - Every character in `SCORE`, `WAVE`, `HULL`, `0-9`, `/` has ≥1 segment;
     all segment coordinates are finite and within the unit cell scaled by
     glyph height; empty/unknown-only strings produce no segments.

3. **`src/render/coreHud.ts` (new)**
   - `createCoreHud(scene): { sync(state: SimState): void }`.
   - For each of the 6 core `FACE_DEFS` entries (duplicate the 6 position/
     rotation tuples locally or export a core-face list from `arena.ts` —
     prefer exporting to avoid drift), create a group at
     `position + normal*0.1` with the face rotation, where
     `normal = (0,0,1).applyEuler(rotation)`. Add 3 `LineSegments` (one per
     line) sharing the 3 line geometries; `frustumCulled = false`.
   - `sync`: cache `lastScore/lastWave/lastHull/maxHullSeen` (max tracked
     like `hud.ts:19,35`). On change only, rebuild that line's shared
     geometry from `buildTextSegments` (dispose the old geometry first).
     Steady-state `sync` allocates nothing and touches no geometry.
   - Line texts: `SCORE ${score}`, `WAVE ${wave}`, `HULL ${hull}/${maxHullSeen}`.
     Line local y offsets: SCORE +3.4, WAVE 0, HULL −3.4.

4. **`src/render/arena.ts` — opaque core**
   - In the `FACE_DEFS` loop, for `def.id >= WallFaceId.CoreNegX` set
     `transparent: false, opacity: 1, depthWrite: true` (keep `color: 0x000000`,
     `emissive: def.color`, initial `emissiveIntensity: 0.15`, `DoubleSide`).
     Outer faces keep the current transparent settings.
   - For core faces only, offset grid and border by `normal * 0.05`
     (compute normal from `def.rotation` via `THREE.Euler`); outer faces
     keep coplanar placement. `sync()` glow logic unchanged.

5. **DOM HUD removal**
   - `index.html`: delete the `#status-bar` div (keep `#hud` wrapper,
     overlays, controls hint).
   - `src/style.css`: delete `#status-bar` and `#hull` rules.
   - `src/render/hud.ts`: delete score/wave/hull element lookups and
     change-caching; keep only pause/game-over overlay toggling.

6. **`src/main.ts` wiring**
   - Import `createCoreHud`, instantiate after `createArenaRenderer`,
     call `coreHud.sync(state)` each frame alongside `hud.sync(state, input)`
     (unconditional, before `renderer.render`).

7. **Docs (per AGENTS.md)**
   - `ARCHITECTURE.md` Rendering section: core faces opaque (black + emissive
     glow, depth-writing, grid/text offset); 3D vector-font HUD on all 6
     core faces via `coreHud.ts`/`vectorFont.ts`, shared geometry rebuilt
     only on value change; DOM HUD reduced to overlays + controls hint.
   - `README.md`: note HUD values are displayed on the inner core walls.

## Validation

- `npm run typecheck`, `npm test`, `npm run build` (all must pass).
- Manual (`npm run dev`): fly around the core — all 6 faces show
  `SCORE`/`WAVE`/`HULL` upright from the corridor, none mirrored;
  core is visibly solid (mines/ship behind it are occluded); proximity
  glow and impact flash still brighten core faces; grid/text show no
  z-fighting at glancing angles; score updates after a mine kill, hull
  after a ship hit; DOM status bar gone, pause/game-over overlays still work.

## Risks / notes

- Opaque core hides anything behind it (intended — it is a solid obstacle
  in the sim). Lasers/particles keep default depth testing, so they are
  correctly occluded; sightline uses `depthTest: false` and is unaffected.
- Text is `LineBasicMaterial` (unlit), so it stays readable regardless of
  the face's emissive glow; it does not inherit proximity/flash brightening.
- Geometry rebuild on value change allocates briefly (same pattern as the
  old DOM `textContent` writes); steady-state frames allocate nothing.
