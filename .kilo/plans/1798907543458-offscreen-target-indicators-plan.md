# Off-screen target indicators

## Goal

Show a screen-edge arrow for every active threat/pickup that is outside the
camera frustum, so the player can tell which way to turn. On-screen targets
are left to the existing 3D models, PIP 2, and reticle.

## Decisions (resolved with user)

- Scope v1: `state.mines` (incl. gold carriers and boss-launched mines),
  `state.enemies` (skirmisher/lancer), `state.boss`, `state.pickups`
  (repair/overcharge). Excluded: `enemyBolts`, boss orbiting `BossMine`s.
- One DOM arrow per off-screen target, clamped to a ring inside the screen
  edge, rotated toward the target. No 3D sprites, no radar, no compass.
- Always on during active play only: `input.locked && !state.dying &&
  !state.gameOver` (same predicate as the reticle in `src/render/hud.ts:131`).
  Hidden in logo/pause/game-over. No toggle key in v1.
- Colour-coded, same arrow shape, boss larger + ring:
  mine `0xff2244`, gold carrier gold `0xffcc00`, skirmisher `0xff8800`,
  lancer `0xff00ff`, boss `0xff8800` (larger, ring), repair pickup
  `0x00ff66`, overcharge pickup `0x00ffff`. Colours match existing
  renderers/sightline (`src/render/sightline.ts:12-26`).
- Camera-relative (chase camera pose), not ship-forward. Hide when in front
  of the camera with `|ndcX| <= 1 && |ndcY| <= 1`; targets behind the
  camera are flipped before clamping so the arrow points the correct way.
  Clamp to `±0.92` NDC. No line-of-sight/core-occlusion gate, no distance
  encoding, no overlap de-duplication in v1.
- No `src/sim/` changes. Pure projection math is THREE-free and unit-tested,
  following `src/render/cameraFraming.ts` + `cameraFraming.test.ts`.

## Batches

### Batch 1 — pure projection (independent; do first)

Files (2):

- `src/render/offscreen.ts` (new): zero-Three.js, zero-alloc (out-param).
  - `export const OFFSCREEN_EDGE_FRACTION = 0.92;`
  - `projectOffscreen(target, cameraPosition, right, up, forward,
    tanHalfFovY, aspect, out)` where `out = { visible: boolean,
    ndcX: number, ndcY: number }`. `visible === false` means on-screen or
    invalid input (`tanHalfFovY <= 0`, `aspect <= 0`, non-finite values).
    Compute `rel = target - cameraPosition`, `depth = rel·forward`,
    `x = rel·right`, `y = rel·up`. If `depth > 0` and
    `|x / (depth * tanHalfFovY * aspect)| <= 1` and
    `|y / (depth * tanHalfFovY)| <= 1`, set `visible = false`. Otherwise
    `visible = true` and clamp the NDC to `±OFFSCREEN_EDGE_FRACTION`,
    multiplying both components by `-1` when `depth <= 0` (behind camera)
    before clamping. Use `Math.abs(depth)` in denominators.
  - Types for the basis vectors: plain `{ x: number; y: number; z: number }`
    (structurally compatible with `THREE.Vector3` and `sim/vec3.ts Vec3`).
- `src/render/offscreen.test.ts` (new): front-centre on-screen, front
  left/right/above/below just outside frustum clamps to the correct edge,
  behind-camera target flips to the opposite edge, target directly behind
  (zero right/up components) is off-screen, diagonal target clamps both
  axes, `depth` just above 0 does not produce NaN/Infinity, invalid
  `tanHalfFovY`/`aspect` hide, aspect widens the horizontal NDC denominator.

### Batch 2 — DOM indicators + wiring (dependent on Batch 1)

Files (3):

- `src/render/offscreenIndicators.ts` (new): `createOffscreenIndicators()`
  returns `{ sync(camera, state, input) }`.
  - Preallocate at creation one `<div class="offscreen-marker">` per pool
    slot: `config.minePoolSize (16) + config.enemyPoolSize (4) + 1 boss +
    config.pickupPoolSize (8) = 29` max, appended to `#hud` (fallback
    `document.body`, as in `hud.ts:53`). No DOM creation in `sync()`.
  - `sync()` is allocation-free: preallocated `THREE.Vector3` scratch for
    `right`/`up`/`forward` (derived from `camera.matrixWorld` columns after
    `camera.updateMatrixWorld()` — required, because `chaseCamera.update()`
    does not refresh the scene graph; see `src/main.ts:385-392` comment),
    one `projectOffscreen` out-object, and a mine-bob scratch. Derive
    `tanHalfFovY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))` from
    the live `camera.fov`/`camera.aspect` already maintained by
    `src/render/scene.ts:29-30` (do not recompute FOV).
  - Visibility gate first: if `!(input.locked && !state.dying &&
    !state.gameOver)`, hide all markers and return.
  - Iterate in fixed order — mines, enemies, boss, pickups — assigning
    pool slots in that order; hide unused slots. Skip inactive entries
    (`mine.active`, `enemy.active`, `state.boss.active`, `pod.active`).
    Use the bobbed mine position
    (`position + bobAxis * sin(bobPhase) * MINE_BOB_AMPLITUDE`, matching
    `src/render/mines.ts:125-127`) so the arrow matches the mesh.
  - For visible projections: pixel position
    `x = width/2 + ndcX * width/2`, `y = height/2 - ndcY * height/2`
    using `window.innerWidth/innerHeight`; rotation (glyph points up at
    `rotate(0)`) `Math.atan2(x - width/2, -(y - height/2))` in degrees.
    Set `style.left/top/transform`, colour class or inline colour, and
    `boss` class for the larger ringed variant. Hide when `!visible`.
- `src/style.css`: `.offscreen-marker` — fixed/absolute, `pointer-events:
  none`, centred on its pixel position (`translate(-50%, -50%)` composed
  with rotation), chevron/arrow glyph via `border`/`clip-path` or a rotated
  CSS triangle, glow via `box-shadow`/`text-shadow`-style neon matching
  `#aim-reticle` (`style.css:28-39`); `.offscreen-marker.boss` larger with
  ring outline; reuse `.hidden` convention. Ensure `#hud` stacking keeps
  markers above the canvas but below pause overlay text if needed.
- `src/main.ts` (lines ~55, ~623-634): create the indicators next to the
  other renderers, call `offscreenIndicators.sync(camera, state, input)`
  after `chaseCamera.update(...)`/`snap(...)` and before/after
  `hud.sync(...)` (order vs. `hud.sync` does not matter; it must be after
  the camera update so `camera.position`/`matrixWorld` are current).

### Batch 3 — docs (dependent on Batch 2)

- `ARCHITECTURE.md`: add the off-screen indicators module, its
  camera-relative projection, pool sizing, and visibility rule.
  `README.md`: no change (no new keys/controls).

## Failure modes / edge cases covered

- Behind-camera flip, near-plane (`depth` near 0), roll (basis from
  `camera.matrixWorld`, not ship orientation), ultrawide FOV (live
  `camera.fov`/`aspect`), resize (markers recomputed every frame from
  `window.innerWidth/innerHeight`).
- Paused/unlocked/dying/game-over: all markers hidden.
- Pool exhaustion: fixed pool of 29 covers every active slot; extra
  iterations never allocate.

## Validation

- `npm run typecheck`, `npm test` (new `offscreen.test.ts` included),
  `npm run build`.
- Manual: start a wave, look away from mines/hunters/boss/pickups and
  confirm edge arrows appear in the correct direction (incl. behind and
  above/below), disappear as targets enter the frustum, and hide on
  pause/game over.
