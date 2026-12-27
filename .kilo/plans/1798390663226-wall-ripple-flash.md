# Wall ripple flash + dimmer outer grid

## Goal
Replace the static r=10 bounce disc on outer walls with an expanding
ripple (bright ring front + fading interior trail) so the effect stays
localizable when the ship is close to the wall and fills the camera
view. Dim the outer grid's default/proximity brightness so the ripple
stands out. Mines and ship share the bounce path, so both get the
ripple automatically.

## Decisions (confirmed with user)
- Outer grid only: default `0.08 -> 0.04`, proximity `0.3 -> 0.15`
  (max `0.19`). Core emissive planes and laser single-cell flash
  unchanged.
- Ripple shape: bright ring front + fading interior trail (not pure
  ring, not disc + ring).
- Ripple timing: speed `16 u/s`, max radius `10` (reuse
  `flashRadius`), Gaussian half-width `2.5 u` (front reaches rim in
  ~0.63 s).
- Scope: outer grid only. Core faces have no grid (scalar emissive
  plane) — no core ripple. Laser flash unchanged.

## Current state (verified)
- `src/render/arena.ts:222` — `baseIntensity = 0.08 + face.proximity * 0.3`;
  `buildGrid` initial vertex colors use `0.08`.
- `src/render/arena.ts:234-244` — disc via
  `flashProfile(flashFalloff(d, flashRadius, flashEdgeFactor)) * 0.7`.
- `src/sim/arena.ts:19-26` — `WallFaceState` has `flash`, `flashPoint`,
  `laserFlash`, `laserFlashPoint`; no age. `recordFlash` sets
  `flash = 1` and `flashPoint`.
- `src/sim/game.ts:200-211` — decay loop: `flash *= exp(-3dt)`,
  `laserFlash *= exp(-6dt)`. `stepSim` dying branch returns before
  this loop, so flashes freeze during the death hold.
- `src/sim/config.ts:60-67` — `flashRadius: 10`, `flashEdgeFactor: 0.2`.
- Proximity is ship-only (`computeProximity`, warningRange 12).

## Implementation

### 1. Config — `src/sim/config.ts`
- Add `rippleSpeed: number` and `rippleWidth: number` to
  `ArenaConfig`; set `rippleSpeed: 16`, `rippleWidth: 2.5` in
  `DEFAULT_CONFIG.arena`.
- Remove `flashEdgeFactor` (dead once the disc is gone). Keep
  `flashRadius` as the ripple max radius.

### 2. Sim ripple state + pure function — `src/sim/arena.ts`
- Add `flashAge: number` to `WallFaceState`; init `0` in
  `createWallFaces`.
- `recordFlash`: also set `face.flashAge = 0` (ripple restarts on
  every bounce, including corner bounces on two faces).
- Add pure, testable function:
  ```ts
  export function rippleIntensity(
    distance: number, age: number, speed: number, width: number, maxRadius: number,
  ): number
  ```
  Semantics: front radius `r = age * speed`. Return `0` if
  `age < 0`, `distance > maxRadius`, or `r > maxRadius`.
  Front term: Gaussian `exp(-0.5 * ((distance - r) / width)^2)`
  (peak 1 at the front). Trail term (only when `distance < r`):
  `0.4 * (1 - distance / r) * exp(-2.5 * age)` — interior behind the
  front, fading with age. Return `max(front, trail)`.
- Remove `flashFalloff` (only used by the old disc + its tests).

### 3. Age flashes in `stepSim` — `src/sim/game.ts`
- Extract the decay loop into a local helper
  `ageFlashes(state, dt, config)` that decays `flash`/`laserFlash`
  as today and increments `flashAge` (guarded to
  `flashAge < flashRadius / rippleSpeed` so it stays bounded).
- Call it in the normal path (replacing the inline loop) and in the
  `dying` branch (mines still bounce there via `updateMines`, so
  their ripples should age instead of freezing). Keep the dying
  branch's other behavior (no `computeProximity`) unchanged.
- `resetSim`: reset `face.flashAge = 0` alongside `flash`.

### 4. Render — `src/render/arena.ts`
- `baseIntensity = 0.04 + face.proximity * 0.15`.
- Replace the disc term with
  `rippleIntensity(d, face.flashAge, config.arena.rippleSpeed,
  config.arena.rippleWidth, config.arena.flashRadius) * 0.7`
  for both segment vertices. Remove `flashProfile` and the
  `flashFalloff` import.
- `buildGrid` initial vertex colors: `0.08 -> 0.04` (sync overwrites
  every frame; keep the initial frame consistent).
- Laser cell term (`laserFlash * 0.7`) and core-face emissive
  formula (`0.15 + proximity * 1.5 + flash * 2.5`) unchanged.

### 5. Tests
- `src/sim/arena.test.ts`: replace `flashFalloff` tests with
  `rippleIntensity` tests — peak 1 at `distance == age * speed`;
  Gaussian falloff away from front; trail behind front is `<` front
  peak and decreases with age; `0` beyond `maxRadius` and once the
  front passes `maxRadius`; age 0 lights only `distance ~ 0`.
  Bounce tests: assert `flashAge === 0` after `collideArenaSphere`.
- `src/sim/game.test.ts`: after a bounce step, `flashAge` is
  `dt` (reset to 0 by `recordFlash`, then aged once); a second
  bounce resets it. Existing `flash` decay tests (`exp(-3dt)`)
  unchanged.
- `src/sim/mines.test.ts`, `src/sim/lasers.test.ts`: no changes
  expected (flash/laserFlash assertions unaffected).

### 6. Docs
- `ARCHITECTURE.md`: arena/rendering sections — ripple, `flashAge`,
  new config fields, dimmed grid values.
- `README.md`: wall-flash description (ripple instead of disc).

## Validation
- `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`.
- Manual: bounce ship into an outer wall — ring expands from the
  contact point and fades at the rim; proximity glow is dimmer;
  mine bounce ripples the same way; laser cell flash unchanged.

## Risks / notes
- Grid spacing is 4 u; width 2.5 u Gaussian keeps vertices within
  ~2.5 u of the front above 0.6, and the front moves only
  `16/60 ≈ 0.27 u` per sim tick, so no vertex is skipped.
- `sync` runs per render frame but `flashAge` advances only on sim
  ticks (60 Hz) — same stepping as the current flash decay.
- Out of scope: core-face ripple, laser ripple, changing
  `flashRadius`/`warningRange`, camera changes.
