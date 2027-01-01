# Logo Fly-In: Start Close/Below, Recede and Shrink to Final Size

## Context (current behaviour)

- `src/render/logo.ts:41-44, 195-208` — logo is a camera-parented group at
  `z = -LOGO_PLANE_DISTANCE` (-12). Each letter mesh sits at local `z = 0`
  with constant `meshScale = unitScale * layout.scale`; only its `y` animates
  via `letterFlyY`. No depth or scale animation exists.
- `src/render/logoMath.ts:1-5, 110-119` — `LOGO_PLANE_DISTANCE = 12`,
  `LOGO_FLY_DURATION = 0.85`; `letterFlyY` eases the apparent baseline from
  `landY - (visibleHeight/2 + letterHeight)` to `landY` with `easeOutCubic`.
  All letters already share one `letterProgress`, one baseline, and the
  cube-face landing from `computeLogoLanding` — all of that stays.
- `src/render/logo.ts:189-193` — layout (`computeLogoLayout`) and landing
  (`computeLogoLanding`) are recomputed per frame and stay unchanged.

## Decisions (resolved with user)

1. **Direction**: start *closer* to the camera (depth 5 u, so perspective
   makes letters appear larger), below the viewport, then recede (move
   back) to the 12 u plane while rising. Starting farther would make them
   appear smaller first, contradicting the request.
2. **Magnification**: start depth `5` u → apparent size `12/5 = 2.4×` final,
   shrinking to `1×` at the plane. Local mesh scale stays the final
   `meshScale`; perspective alone produces the shrink.
3. **Easing**: one shared `easeOutCubic(progress)` drives both depth
   (5 → 12) and the existing Y rise — lock-step, no new timing constants.
4. **Apparent X fixed**: the row's apparent (plane-equivalent) x per letter
   is unchanged from today; only depth and apparent Y change. Local x/y
   are back-projected from the apparent values, so there is no sideways
   drift and the row stays on one horizontal line.
5. **Start height**: keep the current apparent-Y start from `letterFlyY`
   unchanged (letters are partly visible, large, at the bottom on frame 1).

## Batch 1 — Pure math + tests (sequential within batch: API first, then tests)

Files (2): `src/render/logoMath.ts`, `src/render/logoMath.test.ts`.
Independent of Batch 2 only in the sense that Batch 2 must wait for the
new API names; do not start Batch 2 until Batch 1 compiles/tests pass.

### 1a. `src/render/logoMath.ts`

- Lines 1-5: add `export const LOGO_FLY_START_DEPTH = 5;` next to
  `LOGO_PLANE_DISTANCE`.
- After `letterFlyY` (lines 110-119), add:
  - `letterFlyDepth(progress, startDepth = LOGO_FLY_START_DEPTH, endDepth = LOGO_PLANE_DISTANCE): number`
    returning `startDepth + (endDepth - startDepth) * easeOutCubic(progress)`
    (clamping is inherited from `easeOutCubic`).
  - `export interface LogoLocalPose { x: number; y: number; z: number }`
    and `apparentToLogoLocal(x, y, depth, planeDistance, out): LogoLocalPose`
    that writes into the caller-supplied `out` (no allocation — matches the
    `computeLogoLayout(input, out)` precedent and the zero-allocation rule
    for `render.sync` hot loops) and returns `out`:
    `out.x = x * depth / planeDistance`,
    `out.y = y * depth / planeDistance`,
    `out.z = planeDistance - depth`.
    Rationale: group is at camera-space `z = -planeDistance`, so mesh local
    `z = planeDistance - depth` puts the mesh at camera depth `depth`;
    local x/y scaled by `depth / planeDistance` make its *apparent*
    (plane-equivalent) position exactly `(x, y)` while perspective
    magnifies its size by `planeDistance / depth`.
- Do not change `letterFlyY`, `letterProgress`, `easeOutCubic`,
  `computeLogoLayout`, `computeLogoLanding`, or any other constant.

### 1b. `src/render/logoMath.test.ts`

- Constants block (lines 19-31): expect `LOGO_FLY_START_DEPTH` to be `5`.
- New `describe('letterFlyDepth')`: `0 → 5`, `1 → 12`, `0.5 → 5 + 7 * 0.875`
  (11.125), monotonic increasing over 0..1, clamps for inputs `< 0` / `> 1`,
  and honours custom start/end depths.
- New `describe('apparentToLogoLocal')`: at `depth === planeDistance`
  returns `(x, y, 0)` unchanged; at `depth = 5, planeDistance = 12` returns
  `(x * 5/12, y * 5/12, 7)`; returns the same `out` object it was given
  (identity check, no fresh allocation); local x/y grow monotonically with
  depth and local z falls to 0 at the plane.
- Leave all existing tests untouched (especially `letterFlyY`).

## Batch 2 — Renderer + docs (depends on Batch 1)

Files (2): `src/render/logo.ts`, `ARCHITECTURE.md`.

### 2a. `src/render/logo.ts`

- Lines 1-19: import `letterFlyDepth` and `apparentToLogoLocal` from
  `./logoMath` (and type `LogoLocalPose` if used for the scratch).
- Lines 64-68 (scratch area): preallocate `const flyPose: LogoLocalPose = { x: 0, y: 0, z: 0 }`.
- Lines 195-208 (per-letter loop): compute `const depth = letterFlyDepth(progress)`
  once before the loop (shared by all letters). Inside the loop keep the
  existing apparent-x computation
  `(layout.positions[i] as number) + landing.centerX + entry.centerX100 * meshScale`
  and the existing `landY` / `letterFlyY(progress, ...)` apparent-Y
  computation, then replace `entry.mesh.position.set(x, y, 0)` with:
  `apparentToLogoLocal(x, y, depth, LOGO_PLANE_DISTANCE, flyPose);`
  `entry.mesh.position.set(flyPose.x, flyPose.y, flyPose.z);`
  Keep `entry.mesh.scale.setScalar(meshScale)` exactly as-is (the shrink
  comes from depth, not scale). Update the comment above the loop to
  describe: apparent position fixed in x, rising in y, receding 5 → 12 u
  so apparent size falls 2.4× → 1×.
- No other changes: landing projection, layout, font loading, materials,
  `elapsed` reset, and the `mesh.frustumCulled = false` (already set, so
  letters at local z = +7 remain rendered) are untouched.

### 2b. `ARCHITECTURE.md`

- Logo paragraph (around lines 462-490): replace the "fly up together …
  from below the viewport" description with the depth motion: all letters
  share one easeOutCubic progress, start at camera depth 5 u (2.4× apparent
  size) below the viewport with apparent x fixed, and recede to the 12 u
  plane while rising, shrinking to final size at the cube-face landing.
  Keep the existing landing/layout/material sentences.

## Out of scope

- `LOGO_FLY_DURATION` (0.85 s), stagger (none), landing anchor / cube fit
  (`LOGO_ANCHOR_Y`, `LOGO_CUBE_FIT_FRACTION`), layout spreading/scaling,
  font, `#logo-prompt`, and all `src/sim/` code.
- No world-anchoring of the logo; it stays camera-parented.

## Risks / edge cases

- Start depth 5 u is far from the 0.1 near plane and in front of the
  camera, so no clipping; `easeOutCubic` clamping keeps depth in [5, 12]
  even for out-of-range progress.
- At progress 0 the row is 2.4× and partly visible at the bottom — accepted
  per decision 5; do not "fix" by lowering the start offset.
- Local x compression at start (`depth/12 = 5/12`) is intentional: apparent
  x is what must stay fixed, not local x.
- Fallback landing (face not in front of camera) uses the identical flight
  math; only `landing.centerX/centerY/targetWidth` differ.

## Validation

1. `npm.cmd run typecheck` (use `npm.cmd` — `npm.ps1` is blocked by the
   PowerShell execution policy in this environment).
2. `npm.cmd test` — all suites pass, including the new `logoMath` tests.
3. `npm.cmd run build` succeeds.
4. Manual check (dev server): on first load and on game over, all letters
   enter together, large at the bottom, shrinking smoothly as they rise
   and settle inside the cube face above `SCORE`, staying on one horizontal
   line with no sideways drift; after landing they hold still at final size.
5. `git diff --stat` touches only `src/render/logoMath.ts`,
   `src/render/logoMath.test.ts`, `src/render/logo.ts`, `ARCHITECTURE.md`.
