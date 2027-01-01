# Boss twin salvo: led first mine, cutoff second mine

## Goal

For the two-mine boss variants (`twinSalvo` on wave 8, `enragedTwinSalvo` on
wave 16 and every later boss wave), launch the first mine exactly like the
single-mine variants (`standard`/`enraged`) — unrotated, velocity-led from
its own orbiting position — and launch the second mine from the **same**
led direction rotated by a deterministic 12°–18° spread in the plane
spanned by the led direction and the player's lateral dodge vector
(falling back to the boss's orbit tangent), so it covers the player's
easiest dodge lane. Single-mine behavior, launch timing, speed, and life
are unchanged.

## Current state (verified against code)

- `src/sim/boss.ts:206-262` `launchMine(state, config, spread)` recomputes
  `computeLeadTarget` from **each** mine's own position, then rotates by
  `spread` around `normalize(cross(dir, (0,1,0)))` — a world-Y plane,
  unrelated to boss motion or the player.
- `src/sim/boss.ts:283-290` `advanceScalePhase`: twin behaviors launch
  mine 1 at `+config.bossTwinSalvoSpread` and mine 2 at
  `-config.bossTwinSalvoSpread` (guarded by `hasOrbitingMine`); others
  launch one unspread mine.
- `src/sim/config.ts:95,183`: `bossTwinSalvoSpread: 0.12` rad (~6.9°).
- `boss.velocity` is the orbit tangent, computed in `updateBoss`
  (`src/sim/boss.ts:516-519`) before `advanceScalePhase` runs
  (`:520`), so it is valid at launch time. `updateBoss` has no
  `InputState`, so the "lateral strafe" reference must be derived from
  `state.ship.velocity`, not from input booleans.
- `src/sim/boss.test.ts:433-486` asserts the old `±spread` behavior,
  including an angle of exactly `2 * bossTwinSalvoSpread` and a
  co-location hack for the two mines (`:447-451`) that the shared
  direction makes unnecessary.
- `ARCHITECTURE.md:302-314` documents the old `±config.bossTwinSalvoSpread`
  launch.

## Resolved decisions

1. **Spread angle**: deterministic from the second mine's pool index, no
   RNG draw. `angle = bossTwinSalvoSpreadMin + (bossTwinSalvoSpreadMax -
   bossTwinSalvoSpreadMin) * (((secondMinePoolIndex * 3) % 8) / 7)`.
   Gives 8 evenly spaced angles from 12° to 18°, varies salvo-to-salvo,
   repeats only after the index pattern wraps. No new `Boss` field.
2. **Shared base direction**: compute the velocity-led direction once,
   from the first (lowest-index orbiting) mine's position, exactly as
   the single-mine path does. Launch mine 1 unrotated with it; launch
   mine 2 with that same unit vector rotated. The inter-mine angle is
   then exactly the spread, regardless of the two mines' positions.
3. **Rotation plane / dodge lane**: primary reference is the component
   of `ship.velocity` perpendicular to the shared led direction
   (`lateral = vel - dir * dot(vel, dir)`). If `|lateral| >= 1.0` u/s,
   rotate mine 2 **toward** that vector. Otherwise fall back to
   `boss.velocity` projected perpendicular to the led direction. If
   that projection is degenerate (length `< 1e-6`), keep the existing
   world-`+Y` rotation-axis fallback (axis `(1,0,0)` when the led
   direction is parallel to `+Y`).
4. **Config**: replace `bossTwinSalvoSpread` with
   `bossTwinSalvoSpreadMin: (12 * Math.PI) / 180` and
   `bossTwinSalvoSpreadMax: (18 * Math.PI) / 180`. No other config
   values change.
5. **Only one orbiting mine left** on a twin behavior: launch that one
   unspread (existing guard preserved; no angle computation needed).

## Batches

No `src/render/` changes are needed: launched-mine meshes, PIP, and
sightline read only `mine.position`/`mine.velocity`, which this change
does not alter structurally. Keep the sim batches separate from docs.

### Batch 1 — Sim: config + launch logic (foundation, do first)

Files: `src/sim/config.ts`, `src/sim/boss.ts` (2 files).

- `src/sim/config.ts:95,183` — replace `bossTwinSalvoSpread` with
  `bossTwinSalvoSpreadMin` / `bossTwinSalvoSpreadMax` (values in
  decision 4). Update the `SimConfig` interface and `DEFAULT_CONFIG`
  only.
- `src/sim/boss.ts:206-262` — refactor `launchMine` into:
  - `computeLedDirection(state, config, mine)`: existing lead logic
    (`computeLeadTarget` from `mine.position`, normalize into
    `state.scratch.tmpVec2`; fallbacks `boss.velocity` then `(0,0,-1)`
    when normalization fails).
  - `launchMineWithDirection(state, config, mine, dir)`: set
    `state = 'launched'`, `life = config.bossMineLife`,
    `velocity = dir * config.enemyBoltSpeed`.
  - `rotateLedDirectionToward(state, config, dir, angle)`: mutate the
    shared direction in place (scratch map: reference vector →
    `scratch.tmpVec`, rotation axis → `scratch.tmpVec3`, `k × v` →
    `scratch.tmpVec4`, direction stays in `scratch.tmpVec2`). Compute
    the lateral reference as in decision 3; if chosen, axis =
    `normalize(cross(dir, reference))` and a positive Rodrigues
    rotation moves `dir` toward the reference. If no reference is
    usable, use the existing `cross(dir, (0,1,0))` axis with the
    `(1,0,0)` parallel fallback. Zero allocations; reuse scratch only.
- `src/sim/boss.ts:283-290` — rewrite the twin branch in
  `advanceScalePhase`: pick the first orbiting mine, compute its led
  direction once, launch it unrotated; if another orbiting mine
  remains, compute the spread from **that second mine's pool index**
  (decision 1), rotate the shared direction toward the lateral/tangent
  reference (decision 3), and launch the second mine with the rotated
  direction. The non-twin branch calls the same compute/launch helpers
  with no rotation, so `standard`/`enraged` stay byte-for-byte the
  same in behavior.

### Batch 2 — Sim tests (dependent on Batch 1)

File: `src/sim/boss.test.ts` (1 file). Depends on Batch 1's new config
names and launch behavior.

- `src/sim/boss.test.ts:441-461` — replace the `±spread` / co-location
  test. New assertions:
  - Exactly 2 launched mines, speeds `enemyBoltSpeed`, orbiting count
    drops by 2; no co-location of the mines is needed anymore.
  - First mine's velocity direction equals
    `normalize(computeLeadTarget(ship pos/vel, first mine's position
    at launch, enemyBoltSpeed) - first mine position)` (capture the
    first mine's position after the shrink tick, before the expand
    tick; import `computeLeadTarget` from `./vec3`).
  - Inter-mine angle equals the decision-1 hash formula for the
    second launched mine's pool index (`state.boss.mines.indexOf(...)`),
    and lies in `[12°, 18°]`.
- Add a lateral-priority test: after the shrink tick, set
  `ship.position` offset from `boss.position` and a large
  `ship.velocity` with a dominant component perpendicular to the led
  direction (pick coordinates and verify numerically that the lateral
  projection dominates the tangent fallback). Assert the second mine's
  velocity is rotated **toward** that lateral direction (e.g. its
  component along the lateral unit vector exceeds the first mine's).
- Add a tangent-fallback test: `ship.velocity = (0,0,0)` after the
  shrink tick; capture `boss.velocity` (already recomputed by the
  shrink `updateBoss` call) and assert the second mine is rotated
  toward the tangent's perpendicular-to-led projection by the same
  invariants.
- Keep `src/sim/boss.test.ts:463-470` (one mine left → one unspread
  launch) and confirm the single-mine launch tests
  (`:302-335`) still pass unchanged. Add an assertion that the lone
  launch is unspread (direction equals the raw lead direction).

### Batch 3 — Docs (dependent on Batch 1, independent of Batch 2)

File: `ARCHITECTURE.md` (1 file). May run in parallel with Batch 2
once Batch 1 is merged, since it only needs the new config names.

- `ARCHITECTURE.md:302-314` — replace the `±config.bossTwinSalvoSpread`
  sentence with: first mine unrotated and velocity-led from its own
  position; second mine reuses the same led direction rotated by a
  deterministic 12°–18° spread derived from its pool index, in the
  plane spanned by the led direction and the player's lateral velocity
  component (boss orbit tangent fallback), covering the dodge lane.

## Validation

After Batches 1–2 (and Batch 3 for docs):

- `npm run typecheck`
- `npm test` (full suite; `src/sim/boss.test.ts` in particular)
- `npm run build`
- `grep -r bossTwinSalvoSpread src/ ARCHITECTURE.md` — no stale
  references to the removed single-spread field.

## Risks / edge cases

- **Scratch aliasing**: the shared direction lives in
  `scratch.tmpVec2` across both launches; the first mine's
  `velocity` must be written before rotation mutates `tmpVec2`, and
  the rotation helper must not clobber the reference/axis before the
  Rodrigues formula consumes them.
- **Sign of rotation**: verify with a test that a positive angle with
  axis `cross(dir, reference)` moves `dir` toward `reference`, not
  away — the old code's `cross(dir, +Y)` convention does not transfer.
- **`boss.velocity` zero**: if a launch somehow occurs before the
  first post-growth `updateBoss` position update, the tangent
  projection degenerates and the `+Y` fallback applies — no NaN.
- **Second mine origin offset**: mine 2 starts up to 5 u from mine 1
  (orbit radius 2.5) but flies the rotated shared direction; this is
  intended, and its intercept differs slightly from the shared lead
  point. Do not "fix" by recomputing the lead per mine (decision 2).
- **Custom configs**: any test or fixture constructing a `SimConfig`
  literally must use the new Min/Max fields; the repo uses
  `DEFAULT_CONFIG` everywhere.

## Out of scope

Render/PIP/sightline, hunter lead targeting, single-mine behaviors,
orbit reversal on twin hits, enrage multiplier, supply mines, launch
timing (`bossShrinkDuration`/`bossExpandDuration`), mine speed/life,
and wave composition.
