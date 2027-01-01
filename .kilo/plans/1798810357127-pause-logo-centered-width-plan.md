# Pause logo: always screen-centred, fixed 0.75 viewport width

## Problem

The pause logo reuses the core-face anchor landing from the animated
start/game-over logo (`src/render/logo.ts` `sync`, lines 175–202):

- `computeLogoLanding` (`src/render/logoMath.ts`, lines 194–214) centres the
  row on the projected world anchor `(0, 7.25, 10)` (`centerX = anchor.x`,
  `centerY = anchor.y`) and sizes it at
  `LOGO_CUBE_FIT_FRACTION` (0.8) × the projected face width — unbounded.
- When the camera is close to the +Z core face (screenshot: ship paused
  near the core), the projected face width exceeds the viewport, so the
  logo overflows the right edge and is off-centre; size varies with
  camera distance/orientation.

The animated path already has a screen-centred fallback
(`centerX: 0, centerY: 0, targetWidth: LOGO_TARGET_WIDTH_FRACTION (0.9) ×
visibleWidth`) used when the face is not in front or the anchor projects
off-screen. The pause logo should always use a fixed screen-centred
layout instead of the anchor.

## Decision (confirmed)

- **Pause only.** `animate = false` (only reached via
  `computeLogoPaused` in `src/main.ts` line 597) bypasses the anchor
  projection entirely. Animated start/game-over behaviour is unchanged.
- **Fixed size:** `targetWidth = 0.75 × visibleWidth` (new
  `LOGO_PAUSE_WIDTH_FRACTION = 0.75`), `centerX = 0`, `centerY = 0`
  (screen centre, both axes). Size is therefore constant for a given
  viewport/aspect/fov and recomputed each frame as before on resize.
- The pause text below the logo needs no change: with `centerY = 0` the
  existing `logoTextTopFraction(landY, …)` → `hud.sync` positioning
  already places it just below the baseline.

## Batches

### Batch 1 — pure math + tests (independent; run first)

- `src/render/logoMath.ts`
  - Add `export const LOGO_PAUSE_WIDTH_FRACTION = 0.75;` next to the
    other `LOGO_*` constants (lines 1–9).
  - Add pure helper after `computeLogoLanding` (~line 214):
    ```ts
    // Screen-centred landing for the static pause logo: always centred
    // on the screen at a fixed fraction of the viewport width, ignoring
    // the core-face anchor (whose projected width is unbounded when the
    // camera is close to the core).
    export function pausedLogoLanding(visibleWidth: number): LogoLanding {
      return { centerX: 0, centerY: 0, targetWidth: LOGO_PAUSE_WIDTH_FRACTION * visibleWidth };
    }
    ```
- `src/render/logoMath.test.ts`
  - After the `computeLogoLanding` describe (~line 260), add
    `describe('pausedLogoLanding')`: `visibleWidth = 20` →
    `{ centerX: 0, centerY: 0, targetWidth: 15 }` (0.75 × 20), and
    assert it differs from the 0.9 animated fallback.
  - Existing `computeLogoLanding` tests untouched.
- Verify: `npm.cmd run typecheck; if ($?) { npm.cmd test }`.

### Batch 2 — logo rendering (dependent on Batch 1)

- `src/render/logo.ts`
  - Import `pausedLogoLanding` (lines 5–20 import block).
  - In `sync` (lines 175–202), branch on `animate`:
    ```ts
    const landing = animate
      ? computeLogoLanding(anchor, left, right, visibleHeight * camera.aspect, visibleHeight,
          LOGO_TARGET_WIDTH_FRACTION * visibleHeight * camera.aspect)
      : pausedLogoLanding(visibleHeight * camera.aspect);
    ```
    When `!animate`, skip `camera.updateMatrixWorld()` and the
    anchor/left/right projections entirely (they exist only to feed
    `computeLogoLanding`).
  - Everything else unchanged: `progress` forced to 1 and `depth = 12`
    for the static pose, `landY`/`textTopFraction` computation,
    preallocated `flyPose`, `mesh.scale.setScalar(meshScale)`, early
    return for `!built || !visible`.
- Verify: `npm.cmd run typecheck; if ($?) { npm.cmd test }`.

### Batch 3 — docs (independent of Batch 2; may run in parallel)

- `ARCHITECTURE.md` (~line 500, pause sentence): state that the static
  pause logo bypasses core-face anchoring and is screen-centred at
  `LOGO_PAUSE_WIDTH_FRACTION` (0.75) of the viewport width, so its
  position/size do not vary with camera distance to the core.

## Out of scope

- No changes to `src/sim/`, `src/render/hud.ts`, `src/main.ts`,
  `src/style.css`, animated landing/anchoring, letter height
  (`LOGO_LETTER_HEIGHT_FRACTION`), or the pause-text positioning.
- No new constants for vertical placement: `centerY = 0` (screen centre).

## Validation

1. `npm.cmd run typecheck; if ($?) { npm.cmd test }; if ($?) { npm.cmd run build }`
   (build's >500 kB chunk warning is pre-existing).
2. Manual: pause (Esc / pointer-lock exit) while close to the +Z core
   face — the screenshot scenario: logo fully on screen, horizontally
   centred, 75% of viewport width, resume text below it, undimmed.
   Pause far from the core and after resizing: same centred 75% width.
   Start and game-over: fly-in and final anchored/fallback landing
   unchanged.
3. `git diff --stat` — expect only `src/render/logoMath.ts`,
   `src/render/logoMath.test.ts`, `src/render/logo.ts`, `ARCHITECTURE.md`.
