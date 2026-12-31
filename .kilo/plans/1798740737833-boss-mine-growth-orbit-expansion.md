# Boss mine growth + orbit expansion

## Goal

Boss mines currently appear at full size (0.5) and full orbit radius (2.5) the
instant `spawnBoss` runs, then sit frozen at fixed phases while the boss core
grows (`src/sim/boss.ts:456-459` early-returns during growth, `boss.age` stays
0, `recomputeOrbitingMinePositions` uses the constant `bossMineOrbitRadius`).
Change this so, during the boss-core growth phase:

1. Each boss mine grows tiny → normal size, like the core.
2. Each mine's orbit radius expands from the boss centre to the normal
   `bossMineOrbitRadius`.
3. Mines do not orbit (phase does not advance) until the normal radius is
   reached.
4. When orbiting starts, initial phases are chosen to maximise separation
   between mines.

## Resolved decisions (user-confirmed)

- **Orbit expansion:** linear `0 → bossMineOrbitRadius` with the same
  growth progress `t = clamp(spawnAge / mineGrowDuration, 0, 1)` as the core.
  At `t = 0` all mines are coincident at the boss position; they move
  radially outward along their initial `u` direction. No easing, no new
  config field, no separate duration.
- **Initial separation:** deterministic greedy max-min search over phases
  (phase is the only free variable per mine; orbit plane `u`/`v` and speed
  formulas are unchanged). Place mines in pool order; for each mine try a
  fixed grid of 64 candidate phases (`k * 2π / 64`) and keep the phase
  maximising the minimum 3D chord distance to already-placed mines at
  `bossMineOrbitRadius`; tie-break by first (lowest) candidate. No RNG
  consumption — wave determinism (`debug=N`) and RNG order are untouched.
  Paired mines (`i >= orbitCount`, sharing a plane) naturally land ≈ π apart.
- **Mine size:** absolute-start linear interpolation like
  `mineCurrentRadius` / `enemyCurrentRadius`:
  `mineGrowStartRadius (0.1) → bossMineRadius (0.5)` over the same
  `mineGrowDuration`, driven by `boss.spawnAge`. Not proportional to
  `bossCurrentScale`.
- **Orbiting start:** no extra hold. `boss.age` stays frozen during growth
  (existing behaviour); the first `age` advance is the growth-crossing tick
  in `updateBoss`, where the orbit radius is already full. This matches the
  existing mines/hunters crossing-tick convention.
- **Out of scope:** shrink/expand phase still affects only the core sphere
  (`bossCurrentScale` phase factor); mine size/orbit radius are not
  phase-scaled. Orbiting mines remain unhittable; launched mines remain
  full-size (launches only happen after growth). No config changes.
  No `src/render/` tests (no WebGL tests per AGENTS.md).

## Current-state anchors (verified)

- `src/sim/boss.ts:108-132` — `bossCurrentScale` / `bossCurrentRadius`
  (growth interpolation `mineGrowStartRadius → bossRadius`).
- `src/sim/boss.ts:177-190` — `recomputeOrbitingMinePositions`: angle
  `phase + speed * boss.age`, constant `config.bossMineOrbitRadius`.
- `src/sim/boss.ts:389-422` — `spawnBoss` mine-orbit assignment: Fibonacci
  hemisphere normals (≤ 8 orbits), `speed = ±(0.35 + 0.05 * orbitIndex)`,
  old analytic phase `(orbitIndex / orbitCount) * 2π + (i >= orbitCount ? π : 0)`.
- `src/sim/boss.ts:453-459` — `updateBoss` growth branch: advances only
  `spawnAge`, returns before any recompute.
- `src/sim/boss.ts:421-422` — `spawnBoss` ends with `recomputeOrbitingMinePositions`.
- `src/render/boss.ts:83-101` — `sync`: boss group scaled by
  `bossCurrentScale`; mine groups positioned, never scaled.
- `src/sim/boss.test.ts:102-119` — spawn test asserts distance
  `bossMineOrbitRadius` at spawn (must change to 0).
- `src/sim/boss.test.ts:145-172` — growth tests (age frozen, anchored).

## Batches

### Batch 1 — Sim: growth helpers, expanding orbits, greedy phases (dependent: none)

Files (2): `src/sim/boss.ts`, `src/sim/boss.test.ts`.

1. `src/sim/boss.ts:108-132` area — add internal helper
   `bossGrowthT(boss, config): number` returning `1` when
   `mineGrowDuration <= 0` or `spawnAge >= mineGrowDuration`, else
   `clamp(spawnAge / mineGrowDuration, 0, 1)`. Add exported pure helpers:
   - `bossMineCurrentRadius(boss, config)`:
     `mineGrowStartRadius + (bossMineRadius - mineGrowStartRadius) * t`.
   - `bossMineCurrentOrbitRadius(boss, config)`:
     `bossMineOrbitRadius * t`.
   Do not refactor `bossCurrentScale` (keep its shrink/expand behaviour
   byte-identical); helpers may share only the new `bossGrowthT`.
2. `src/sim/boss.ts:177-190` — `recomputeOrbitingMinePositions`: compute
   `orbitRadius = bossMineCurrentOrbitRadius(boss, config)` **once** before
   the loop (zero allocation, hot-loop safe) and use it instead of the
   constant. Angle formula unchanged (`phase + speed * boss.age`); during
   growth `age === 0`, so mines move only radially.
3. `src/sim/boss.ts:453-459` — growth branch: after `spawnAge += dt`, if
   still `< mineGrowDuration`, call
   `recomputeOrbitingMinePositions(boss, config)` before `return` (positions
   track the expanding radius; boss stays anchored, `age`/`angle`/supply/
   enrage untouched). The crossing tick falls through to the existing path,
   whose final recompute uses the full radius. `spawnHoldTimer` early-return
   above is unchanged, so expansion freezes with the hold.
4. `src/sim/boss.ts:389-422` — replace the analytic phase assignment with
   the greedy max-min search: for mine `i`, iterate 64 candidate phases,
   compute candidate unit direction `cos(a) * u + sin(a) * v`, score it by
   the minimum chord distance to previously placed mines (recompute each
   previous mine's direction from its stored `u`/`v`/`phase` — no extra
   storage, spawn-time only). Keep the candidate with strictly greatest
   min-distance (first wins ties). Assign `mine.phase = best`. Keep
   `orbitIndex`, `u`, `v`, `speed`, `state`, `life`, `velocity` assignments
   exactly as-is. No `state.rng` use.
5. `src/sim/boss.test.ts` — update + add tests:
   - `:102-119` spawn test: at spawn every orbiting mine is at distance 0
     from the boss (orbit radius 0); keep count/behavior assertions.
   - New: `bossMineCurrentRadius` 0.1 at `spawnAge 0`, midpoint at
     `duration / 2`, `bossMineRadius` at `duration` and at `Infinity`.
   - New: `bossMineCurrentOrbitRadius` 0 at 0, `2.5 * 0.5` at midpoint,
     `bossMineOrbitRadius` at `duration` / `Infinity`.
   - Extend `:158-171` growth test: after one `dt`, mine distance from boss
     is `(dt / mineGrowDuration) * bossMineOrbitRadius` and mine direction
     (unit vector from boss) is unchanged vs spawn (radial only, no rotation).
   - New initial-separation test: spawn wave 4, 8, 12, 16; set
     `boss.spawnAge = mineGrowDuration`, call `updateBoss(state, 0, config)`
     (advances nothing, recomputes at full radius, `age` stays 0); assert
     all orbiting-mine positions are pairwise distinct and the minimum
     pairwise distance is `>= 1.25` (half the orbit radius). Also assert
     determinism: two spawns of wave 4 give identical `phase` arrays.
   - Existing tests must keep passing unchanged: `grownBoss` (`spawnAge =
     Infinity`) orbit-distance test, shrink/expand/launch, supply, enrage.

### Batch 2 — Render: scale boss mines by growth (dependent: Batch 1)

Files (1): `src/render/boss.ts`.

1. `:1-15` — import `bossMineCurrentRadius` from `../sim/boss`; update the
   header comment to state mine groups are scaled by
   `bossMineCurrentRadius / bossMineRadius` (growth only).
2. `:92-101` (`sync` mine loop) — after positioning each visible mine
   group, set `group.scale.set(scale, scale, scale)` with
   `scale = mineRadius > 0 ? bossMineCurrentRadius(boss, config) / mineRadius : 1`.
   Launched mines get scale 1 automatically (launch implies growth done).
   Do not touch the boss-group scaling, tumble rotation, or visibility logic.
   No render tests.

### Batch 3 — Docs (independent: can run in parallel with Batches 1–2)

Files (1): `ARCHITECTURE.md`.

1. `:265-268` (boss growth paragraph) — note boss mines grow
   `mineGrowStartRadius → bossMineRadius` and their orbit radius expands
   `0 → bossMineOrbitRadius` over the same `mineGrowDuration`, `boss.age`
   frozen until growth completes.
2. `:287-289` (orbiting mines) — replace "positioned from the boss age"
   with: positioned from `phase + speed * boss.age` at
   `bossMineCurrentOrbitRadius`; initial `phase` chosen by deterministic
   greedy max-min search (64 candidates, pool order, first-wins ties) so
   mines start maximally separated in 3D.
3. `:324-326` (rendered-by paragraph) — add mine growth scaling
   (`bossMineCurrentRadius / bossMineRadius`).
4. Check `README.md` boss paragraph (≈ `:167-169`): no change expected
   (high-level only); only edit if it states mines appear at full size.

## Validation (run once, after Batches 1–2; Batch 3 is docs-only)

- `npm run typecheck`
- `npm test` — full suite; pay attention to `src/sim/boss.test.ts`
  (spawn distance, growth, separation, `grownBoss` orbit tests).
- `npm run build`

## Risks / edge cases

- `mineGrowDuration <= 0`: helpers return full radius / full orbit radius
  immediately; greedy phases still apply. Guarded in `bossGrowthT`.
- `spawnAge = Infinity` (test sentinel / never-spawned): helpers return
  full values; existing `grownBoss` tests unaffected.
- Mines start coincident at the boss centre (radius 0) — intended per the
  confirmed design; they are at minimum size then and expand radially.
  Orbiting mines are unhittable and launch only after growth, so the
  coincident start has no gameplay/collision effect.
- Greedy is sequential/local, not a proven global optimum; it is
  deterministic and strictly better-placed than the old analytic phases for
  cross-plane collisions. Candidate count 64 is a fixed constant in code.
