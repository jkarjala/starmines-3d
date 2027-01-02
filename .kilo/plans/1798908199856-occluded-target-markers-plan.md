# Occluded-target markers (behind the core cube)

## Problem

`src/render/offscreenIndicators.ts` only marks targets that are outside
the camera frustum or behind the camera plane. A target that is inside
the frustum but hidden behind the opaque central core cube
(`src/sim/config.ts:196`, `coreHalf: { x: 10, y: 10, z: 10 }` at the
origin; core faces are opaque/depth-writing per
`src/render/arena.ts:142-148`) projects "on-screen", so no marker
appears and the player cannot tell a target is behind the cube.

## Decisions (resolved)

- **Placement**: at the target's *true* projected screen position,
  floating over the core face — not at the core-face entry point and
  not as a screen-edge arrow.
- **Glyph**: filled, screen-aligned diamond in the target's colour,
  **dimmed** (`opacity: 0.65`) to read as "hidden", distinct from the
  22px up-arrow and from 3D target meshes. Boss keeps its larger size
  and ring.
- **Occlusion test**: `camera → target centre` segment against the
  **exact** `coreHalf` AABB (no radius growth). Centre = bobbed centre
  for mines, as already computed for the off-screen path. Camera (not
  ship nose) is the reference because the chase camera
  (`src/render/camera.ts:35-57`, clamped outside core + `shipRadius`)
  sees a different slice around the cube than the ship.
- **Coverage**: same set as off-screen arrows — mines incl. gold
  carriers, hunters, boss, pickup pods — sharing the same 29-slot
  pool and iteration order. Enemy bolts and orbiting/launched boss
  mines stay excluded. A target consumes at most one slot; off-screen
  takes precedence, occluded only when `depth > 0` and
  `|ndcX| <= 1 && |ndcY| <= 1`.
- **No new module dependency on `src/sim/enemies.ts`**: the slab test
  is re-implemented as a pure helper in `src/render/offscreen.ts`
  (same semantics as `hasLineOfSight`, `src/sim/enemies.ts:267-303`:
  endpoint inside counts as blocked, grazing contact counts as
  blocked). `projectOffscreen` (`src/render/offscreen.ts:37-134`) is
  left untouched.
- **Gating unchanged**: active play only
  (`input.locked && !state.dying && !state.gameOver`); `hideAll()` on
  any other state. `main.ts` needs no change (`sync` signature
  unchanged).
- **Flicker**: none added — no hysteresis, matching the existing
  `|ndc| = 1` on-screen boundary. The marker appears exactly when the
  centre disappears behind the cube.

## Batch 1 — pure math (independent of Batch 2 except via Batch 1's exports)

Files: `src/render/offscreen.ts`, `src/render/offscreen.test.ts`.

1. Add `projectToNdc(target, cameraPosition, right, up, forward,
   tanHalfFovY, aspect, out): boolean` — writes unclamped
   `ndcX = x / (depth * tanHalfFovY * aspect)`,
   `ndcY = y / (depth * tanHalfFovY)` into `out` (`{ ndcX, ndcY }`)
   and returns `true` only when `depth > 0` and both NDC values are
   finite; returns `false` for invalid input (non-finite vectors,
   `tanHalfFovY <= 0`, `aspect <= 0`, `depth <= 0`). No allocations.
2. Add `segmentHitsCore(from, to, coreHalf): boolean` — slab test
   against `[-h, h]^3`, allocation-free, plain `{x, y, z}` args.
   `true` when the segment intersects/touches the box or either
   endpoint is inside it.
3. Tests in `offscreen.test.ts` (all existing 23 tests must stay
   green, unmodified):
   - `projectToNdc`: front-centre values, aspect widening horizontal
     only, `depth <= 0` → `false`, `depth` just above 0 → finite,
     invalid tan/aspect/vectors → `false`.
   - `segmentHitsCore`: clear miss (parallel outside slab), through
     the box, endpoint inside (both ends), parallel inside one slab
     but missing another, grazing a face → blocked.

## Batch 2 — DOM markers (depends on Batch 1 exports)

Files: `src/render/offscreenIndicators.ts`, `src/style.css`.
No `main.ts` change.

1. `offscreenIndicators.ts`:
   - Capture `coreHalf = config.arena.coreHalf` at creation.
   - Add preallocated scratch `ndc: { ndcX: 0, ndcY: 0 }` and an
     `isOccluded` field to `MarkerSlot`.
   - Restructure `show()` (lines 68-108): first `projectOffscreen`
     as today; if `visible`, place the edge arrow and clear the
     `occluded` class (cache-guarded). Otherwise call
     `projectToNdc`; if it returns `false`, or `|ndc| > 1`, or the
     camera position is inside the core AABB (defensive — chase
     camera clamp makes this unreachable), or
     `!segmentHitsCore(camera.position, target, coreHalf)`, return
     `false` (no slot consumed). If occluded, place the diamond at
     `px = width/2 + ndcX * width/2`,
     `py = height/2 - ndcY * height/2` with transform
     `translate3d(x, y, 0) translate(-50%, -50%)` — **no `rotate()`**
     (screen-aligned diamond) — set/clear the `occluded` class
     cache-guarded, share the existing colour/`drop-shadow` caching
     and `.boss` toggling, return `true`.
   - Sync loops (lines 134-171) unchanged apart from the new
     `show()` behaviour; same cursor/hide-from-cursor tail.
2. `style.css` (after `.offscreen-marker` rules, lines 14-31):
   - `.offscreen-marker.occluded { opacity: 0.65; }`
   - `.offscreen-marker.occluded::before { clip-path: polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%); }`
     (specificity `0,2,1` beats the arrow rule; `.boss::after` ring
     is unaffected).

## Batch 3 — docs (depends on Batches 1-2)

File: `ARCHITECTURE.md`.

- Extend the off-screen indicators paragraph with: on-screen targets
  whose camera→centre segment hits the exact core AABB get a dimmed
  diamond at their true projection; same pool/gating; pure helpers
  `projectToNdc` / `segmentHitsCore` in `offscreen.ts`.

## Validation

1. `npm run typecheck && npm test && npm run build` — all green,
   including the pre-existing 23 `offscreen.test.ts` tests.
2. Manual playtest (visual, no automated DOM tests per AGENTS.md):
   - Start a wave, fly so a mine is visible, then move the camera so
     the mine passes behind the core: a dimmed diamond in mine colour
     appears exactly over the core face where the mine projects and
     tracks parallax; it disappears the frame the centre clears the
     cube edge.
   - Gold carrier / hunter / boss / pickup behind the cube show in
     their own colours; boss keeps its ring.
   - A target going off-screen still shows the edge arrow, never
     both markers at once; pause / death / game-over hides all
     markers.
   - No marker for targets visible just past a core edge, and no
     marker when the camera itself is near the cube.

## Out of scope

- Occlusion by anything other than the central core (outer walls are
  transparent; the ship/chase-camera offset is not an occluder).
- Distance encoding, overlap de-duplication, hysteresis, a toggle key,
  or changes to `src/sim/` (including not reusing `hasLineOfSight`).
- Enemy bolts and orbiting/launched boss mines (still excluded).
