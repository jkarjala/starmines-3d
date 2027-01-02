# Fix corner distortion on wide screens (preserve portrait/narrow framing)

## Goal

On wide/ultrawide screens, the fixed 75° vertical FOV in `src/render/scene.ts`
makes the horizontal FOV grow without bound with `aspect`, so arena walls and
enemies are stretched/magnified near the screen corners. Cap the horizontal
FOV at its 16:9 value by shrinking the vertical FOV only when `aspect > 16/9`.
Aspects at or below 16:9 (including all portrait/narrow mobile framing) keep
exactly 75° — one-sided compensation, no symmetric zoom-out on portrait.

Full-bleed only: no letterbox/pillarbox, no renderer viewport inset, no
`src/sim/` changes, no HUD/aim/logo behaviour changes.

## Decisions (agreed)

- Distortion source: the 3D perspective camera, not logo/core-face text or DOM HUD.
- Strategy: FOV compensation (full-bleed). Vertical FOV shrinks on wide
  aspects; the extra width becomes vertical zoom instead of corner stretch.
- Reference aspect: `16/9`. Horizontal FOV preserved at its 16:9 value.
- Formula, for `aspect > 16/9`:
  `verticalFov = 2 * atan(tan(75°/2) * (16/9) / aspect)` (degrees).
  This makes `tan(verticalFov/2) * aspect` constant, so horizontal FOV is
  invariant above the reference.
- No minimum-FOV floor: the invariant holds for every aspect; real displays
  are ≤ ~4:1 (32:9 → ~42.0°).
- Apply at camera construction as well as on `resize` (currently the initial
  camera uses raw aspect + 75° until the first resize event).
- Pure math lives in a new render module with unit tests, following the
  `src/render/logoMath.ts` + `logoMath.test.ts` precedent. No WebGL tests.

## Why consumers need no changes

- `src/render/logo.ts:326-327, 375-385` derives `visibleHeight` from
  `camera.fov` and `visibleWidth = visibleHeight * camera.aspect`. Above 16:9
  the product is capped at the 16:9 value (~32.73 plane units), so the logo
  keeps its 16:9 horizontal extent instead of stretching wider.
- `src/main.ts:393-394` `updateAim` unprojects through the camera projection
  matrix, and `src/render/hud.ts:31-41` `reticleToNdc` is dimension-based;
  both stay consistent automatically when `fov`/`aspect` change together.
- `src/render/camera.ts` (chase camera) does not read FOV/aspect.

## Batches

### Batch A — pure framing math (render) — prerequisite for Batch B

Files (2):

1. `src/render/cameraFraming.ts` (new, ~30 lines, no Three.js imports):
   - `BASE_FOV_DEGREES = 75`, `REFERENCE_ASPECT = 16 / 9`.
   - `verticalFovForAspect(aspect: number): number`:
     - Return `75` when `!(aspect > 0)` (covers 0, negative, NaN) or
       `aspect <= REFERENCE_ASPECT` — portrait/narrow unchanged.
     - Otherwise `2 * (Math.atan(Math.tan((BASE_FOV_DEGREES * Math.PI) / 360) * REFERENCE_ASPECT / aspect) * 180 / Math.PI)`.
     - Pure, no allocations, no module state.
2. `src/render/cameraFraming.test.ts` (new, Vitest, style of
   `src/render/logoMath.test.ts`):
   - Unchanged below/at reference: `9/16`, `3/4`, `1`, `16/10`, `16/9` → exactly `75`.
   - Wide values (assert with `toBeCloseTo(x, 1)`): `2.0` → ~68.6,
     `21/9` → ~60.6, `3440/1440` → ~59.5, `32/9` → ~42.0.
   - Horizontal-FOV invariant: for a sample of aspects > 16/9,
     `tan(fov/2 in rad) * aspect` equals `tan(37.5° in rad) * (16/9)` within
     `1e-10`.
   - Monotonic decreasing as aspect increases (sampled sweep); continuous at
     the boundary (`16/9 + 1e-6` → within 0.1° of 75).
   - Invalid inputs `0`, `-1`, `NaN` → `75`.

### Batch B — wire into scene creation (render) — DEPENDENT on Batch A

File (1), whole file is 29 lines:

1. `src/render/scene.ts:1-29`:
   - Import `BASE_FOV_DEGREES` and `verticalFovForAspect` from
     `./cameraFraming`.
   - Construct the `PerspectiveCamera` (keep near `0.1`, far `500`) with
     `fov = verticalFovForAspect(window.innerWidth / Math.max(1, window.innerHeight))`
     and the matching raw aspect, so the first frame is already compensated.
   - In `resize(width, height)` (lines 22-26): set
     `camera.aspect = width / Math.max(1, height)`,
     `camera.fov = verticalFovForAspect(camera.aspect)`,
     `camera.updateProjectionMatrix()`, then `renderer.setSize(width, height)`
     as before. Keep pixel-ratio cap, fog, background, and the `RenderScene`
     interface unchanged.
   - Do not touch `src/main.ts` — its existing `resize` listener already
     forwards `window.innerWidth/innerHeight`.

### Batch C — documentation — INDEPENDENT (may run in parallel with A/B)

File (1):

1. `ARCHITECTURE.md`, `## Rendering` section (starts line 412): add one short
   paragraph noting the camera's vertical FOV is compensated above 16:9 via
   `src/render/cameraFraming.ts` to cap horizontal FOV, while aspects ≤ 16:9
   (portrait/narrow) keep 75°. No `README.md` change (no user-facing
   usage/behaviour change beyond framing).

No `src/sim/` batch: simulation is aspect-independent by design.

## Explicitly out of scope

- Letterboxing / viewport insetting / black side bars.
- Widening vertical FOV on portrait to preserve horizontal FOV (would change
  established narrow/mobile framing).
- Logo, core-HUD, reticle, sightline, chase-camera, or touch-input changes.
- `test.html` standalone page (not part of the shipped game).

## Validation

1. `npm run typecheck`, `npm test`, `npm run build` (per `AGENTS.md`).
2. Manual (`npm run dev`): confirm at 16:9 the view is pixel-identical to
   before; at 21:9 / ultrawide (browser window resize or fullscreen) corners
   are no longer stretched, the view zooms in vertically, and the reticle,
   sightline, and fired lasers still pass through the reticle pixel.
3. Manual portrait/narrow: narrow browser window or phone aspect — framing,
   logo, and reticle behaviour unchanged from before the fix.

## Risks / failure modes

- Ultrawide vertical zoom hides top/bottom arena relative to the old
  (distorted) view — intended trade-off, decided above.
- Resize during play applies the new FOV immediately with no smoothing;
  matches the previous aspect-only behaviour.
- `height = 0` during resize: existing `Math.max(1, height)` guard retained
  in both construction and `resize`.
