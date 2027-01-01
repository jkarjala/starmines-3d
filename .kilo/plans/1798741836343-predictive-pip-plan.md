# Velocity-predictive PIP (lead indicator) plan

## Goal

Two PIPs: PIP 1 is the existing mouse/reticle pip (camera ray through the reticle).
PIP 2 is one secondary marker at a shootable mover's predicted intercept position.
The player steers PIP 1 onto PIP 2; lock feedback (HUD reticle `.hit`, lock chirp,
sightline highlight) fires **only** when the reticle ray hits PIP 2's predicted
sphere — never for a hit on a target's current position. On lock, firing aims
at the PIP (see Batch 3).

## Settled decisions (interview, do not re-litigate)

- Scope: shootable movers only — active mines, hunters, boss sphere, launched
  boss mines (`state === 'launched'`), active enemy bolts. Excluded: orbiting
  boss mines, pickup pods, inactive entities.
- One PIP 2: angularly closest candidate whose **predicted** centre lies within
  a 10° cone around the camera ray through the reticle (tie-break: nearer to the
  camera). Always shown when selected — no lead-magnitude threshold.
- Cone tested against the predicted position, not the current position
  (a dashing lancer's PIP can be ~28° from its current position; testing the
  current position would make the PIP vanish before lock).
- Prediction: first-order `computeLeadTarget` as-is (`src/sim/vec3.ts:86-104`),
  source = ship nose (`position + forward * 2.0`), speed = `config.laserSpeed`
  (90 u/s). No bob-phase advance, no growth-to-arrival, no quadratic solve.
  Known, accepted limitation: steering hunters and the curving boss orbit are
  best-effort constant-velocity predictions.
- Occlusion: candidate rejected unless `hasLineOfSight(nose, predictedCentre,
  config.arena.coreHalf)` (`src/sim/enemies.ts:267`) is true — no phantom PIP
  for an enemy behind the ±10 inner core.
- Locked firing: `aimTargetPoint` becomes the predicted-sphere entry point and
  `aimDir` = nose→that point (existing 35° cone clamp), so single and twin
  bolts aim at the PIP. Not locked: `aimTargetPoint`/`aimDir` exactly as today.
- Lock also requires the unclamped nose→`pipPosition` angle to be
  `≤ AIM_CONE_MAX_ANGLE` (35°). PIP 2 stays visible (dim) while the ship is
  turned away, guiding the turn; only when the reticle is on the predicted
  sphere **and** the shot is unclamped does `pipLocked` engage.
- Rendering: new `src/render/pip.ts`, always-on (independent of the `L` debug
  toggle), gated only by `input.locked && !state.dying && !state.gameOver &&
  input.pipActive`. Wireframe hit-radius sphere at the predicted centre
  (depthTest off, renderOrder 10) plus a **dashed** line connecting the
  targeted object's current centre (`pipCurrentPosition`, bobbed for mines)
  to PIP 2 (predicted centre) — i.e. the lead vector, not PIP 1→PIP 2.
  Dim (opacity 0.35) unlocked, bright (0.9) locked. Colours reuse the
  `sightline.ts` mapping: mine `0xff2244`, skirmisher `0xff00aa`, lancer
  `0xff6600`, boss/launched `0xff8800`, bolt `0xff44ff` (BOLT_COLOR,
  `src/render/enemies.ts:30`).

## Data flow

`main.ts:updateAim` (per sim step and once per frame, as today) → current
`raycastAim` gives raw PIP 1 point → PIP 2 selection + `rayPredictedSphere`
lock test → `InputState.pip*` fields → renderers (`pip.sync`, `hud.sync`,
`sightline.sync`, `sound.sync`) read only `pip*` for lock feedback.

New `InputState` fields (Batch 1):

```ts
pipActive: boolean;          // a PIP 2 was selected this updateAim call
pipLocked: boolean;          // reticle ray hits the selected PIP's predicted sphere
pipKind: 'mine' | 'enemy' | 'boss' | 'launched' | 'bolt';
pipIndex: number;            // pool index; -1 for the boss sphere
pipPosition: Vec3;           // predicted centre
pipRadius: number;           // hit radius at prediction
pipCurrentPosition: Vec3;    // targeted object's current effective centre
                             // (bobbed for mines); dashed-line start
```

`PIP_CONE_ANGLE = (10 * Math.PI) / 180` in `src/sim/input.ts`, beside
`AIM_CONE_MAX_ANGLE`. No `SimConfig` change.

## Batches

### Batch 1 — Sim state (independent foundation; Batches 2–5 depend on nothing here except via Batch 1 for 3–5)

Files (2):
- `src/sim/input.ts` — lines 28–33 (add `PIP_CONE_ANGLE`), 35–74 (add fields
  above, with comments), 76–102 (`createInputState` defaults: `pipActive`/
  `pipLocked` false, `pipKind: 'mine'`, `pipIndex: -1`, zero vectors,
  `pipRadius: 0`), 104–132 (`resetInputState` resets all pip fields),
  138–152 (`clearTransientInput`: clear `pipActive`/`pipLocked` only, beside
  the existing `aimHitBoss` clear).
- `src/sim/input.test.ts` — extend existing tests: defaults, `resetInputState`
  clears pip fields, `clearTransientInput` clears `pipActive`/`pipLocked`.

### Batch 2 — Render aim helper (independent of Batch 1; can run in parallel)

Files (2):
- `src/render/aim.ts` — add exported `rayPredictedSphere(origin, dir, cx, cy,
  cz, r, config): number` after `raySphere` (lines 87–111). It is `raySphere`
  plus arena guards using the existing private `rayBox` (lines 15–40): return
  `Infinity` if the sphere entry `t` is not finite, `t >=` outer-box exit `t`,
  or a core entry `t > EPS` exists with `t >=` core entry `t`. (Origin inside
  the core must not block, mirroring `raycastAim` lines 149–150.)
- `src/render/aim.test.ts` — add tests: hits predicted sphere dead-centre;
  misses off-axis; blocked when the core lies between origin and sphere;
  blocked when the sphere is beyond the outer wall; returns `Infinity` when
  the sphere is behind the origin.

### Batch 3 — PIP selection + lock in `updateAim` (dependent on Batches 1 and 2)

File (1):
- `src/main.ts` — imports lines 6–21 (add `PIP_CONE_ANGLE`, `computeLeadTarget`,
  `hasLineOfSight`, `MINE_BOB_AMPLITUDE`/`MINE_HIT_RADIUS_SCALE`/
  `mineCurrentRadius`, `enemyCurrentRadius`, `bossCurrentRadius`,
  `rayPredictedSphere`); preallocated scratch beside lines 258–270
  (`pipCandidate`, `pipTargetPos`, `pipToPredicted` — no hot-loop allocations);
  `updateAim` lines 272–371.

  Steps, in order:
  1. Early returns (line 273 `!input.locked`; camera-not-placed lines 280–292):
     clear `pipActive`/`pipLocked`/`pipIndex`/`pipRadius` (the
     camera-not-placed path keeps its existing `aimTargetPoint`/`aimDir`
     fallback untouched).
  2. Keep the existing `raycastAim` block (lines 318–343) unchanged; it sets
     `aimHit` (raw PIP 1) and `aimHit*`. No PIP field is written from it.
  3. PIP 2 selection. Reset `pipActive = false`, `pipLocked = false`,
     `pipIndex = -1`, `pipRadius = 0`, `pipCurrentPosition = (0, 0, 0)`.
     Iterate in fixed order: mines → enemies → boss sphere → launched boss
     mines → enemy bolts. For each candidate (position/velocity/radius per
     the table below), write its effective position into the preallocated
     `pipTargetPos` (bobbed centre for mines, plain `position` otherwise),
     then compute `computeLeadTarget(pipCandidate, pipTargetPos, vel, nose,
     config.laserSpeed)`, and reject if any of: `|pipCandidate − nose| >
     MAX_LASER_RANGE` (108); any component `|pipCandidate| >
     config.arena.outerHalf` component; `!hasLineOfSight(nose,
     pipCandidate, config.arena.coreHalf)`; `cos(angle between aimDirPlain
     and (pipCandidate − aimOrigin)) < cos(PIP_CONE_ANGLE)`. Keep the
     smallest angle (largest cos); tie-break by smaller camera distance
     using: accept when `cos > bestCos + 1e-9`, or `|cos − bestCos| ≤ 1e-9
     && dist < bestDist`. On accept, copy `pipPosition`, `pipRadius`,
     `pipKind`, `pipIndex`, and `pipCurrentPosition = pipTargetPos`, then set
     `pipActive = true`.

     Candidate table:
     | Kind | Filter | Position / velocity | Radius |
     |---|---|---|---|
     | `mine` | `mine.active` | bobbed centre `position + bobAxis·sin(bobPhase)·MINE_BOB_AMPLITUDE` / `mine.velocity` | `mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE` |
     | `enemy` | `enemy.active` | `position` / `velocity` | `enemyCurrentRadius(enemy, config)` |
     | `boss` | `boss.active` | `position` / `velocity` | `bossCurrentRadius(boss, config)` |
     | `launched` | `boss.mines[i].state === 'launched'` | `position` / `velocity` | `config.bossMineRadius * MINE_HIT_RADIUS_SCALE` |
     | `bolt` | `state.enemyBolts[i].active` | `position` / `velocity` | `config.enemyBoltRadius` |

  4. Lock test. If `pipActive`, first require the unclamped nose→`pipPosition`
     angle `≤ AIM_CONE_MAX_ANGLE` (use `aimForward` from line 274; centre
     suffices — entry-point vs centre angle difference is negligible).
     Only then call `rayPredictedSphere(aimOrigin, aimDirPlain, pipPosition,
     pipRadius, config)`. If finite, set `aimHit = aimOrigin + aimDirPlain ·
     t` (apply the existing `MAX_LASER_RANGE` clamp, lines 323–328) and
     `pipLocked = true`. If either check fails, `aimHit` keeps the raw
     raycast value and `pipLocked` stays false. Then fall through to the
     existing `aimTargetPoint` assignment (line 344) and nose→target
     `aimDir` clamp (lines 348–370) unchanged — firing now aims at the PIP
     when locked.
     `aimHit*` remain populated from the current raycast but no longer drive
     any lock feedback (Batches 4–5).

### Batch 4 — PIP rendering + lock consumers (dependent on Batch 1; independent of Batch 3 — can run in parallel with it)

Files (3):
- `src/render/pip.ts` (new) — `createPip(scene, config): { sync(state,
  input) }` (no pose needed: both endpoints come from `InputState`), modelled
  on `sightline.ts:27-172`: preallocated `Float32Array(6)` line +
  `LineDashedMaterial` (dashSize 1.5, gapSize 1.0, `depthTest: false`,
  `renderOrder: 10`), marker = `LineSegments(EdgesGeometry(SphereGeometry(1,
  12, 8), 30), LineBasicMaterial)` with same depth/render-order settings.
  `sync` hides both objects unless `input.locked && !state.dying &&
  !state.gameOver && input.pipActive`. Otherwise: marker at `pipPosition`,
  scaled to `pipRadius`, coloured by `pipKind` (enemy: look up
  `state.enemies[pipIndex]?.kind`; hide if inactive); dashed line from
  `input.pipCurrentPosition` (target's current centre) to
  `input.pipPosition` (predicted centre), then `line.computeLineDistances()`
  and `needsUpdate`. Opacity 0.9 when `pipLocked`, 0.35 otherwise. A
  zero-length dashed line (stationary target, prediction = current centre)
  is harmless and renders nothing visible.
- `src/render/sightline.ts` — lines 64–169: drop the `hitMineIndex`/
  `hitEnemyIndex`/`hitBoss` highlight branches. Line still goes nose→
  `aimTargetPoint` (which is the predicted surface point on lock, so
  convergence is preserved). Highlight sphere only when
  `input.pipLocked && input.pipActive`, at `pipPosition` scaled to
  `pipRadius`, coloured by `pipKind` (same mapping as `pip.ts`); otherwise
  line is cyan `0x00ffff` opacity 0.3 and no highlight. Keep the
  `showSightline`/`locked`/`dying` gate (lines 65–69) and the fallback
  raycast (lines 78–90) for the line endpoint only.
- `src/render/hud.ts` — line 110: `reticle.classList.toggle('hit',
  input.pipLocked)`; update the comment at lines 33–37 accordingly.

### Batch 5 — Lock audio (dependent on Batch 1; independent of Batches 3–4)

File (1):
- `src/audio/sound.ts` — line 600: `const locked = input.locked &&
  input.pipLocked;` (was `input.aimHitMine` only — PIP locks for hunters,
  boss, launched mines and bolts now chirp too, which is intended). Line 515:
  `prevLocked = input.pipLocked;` in the no-context early return.

### Batch 6 — Docs (dependent on Batches 1–5)

File (1):
- `ARCHITECTURE.md` — document PIP 1/PIP 2, the 10° predicted-position cone,
  first-order prediction + nose source, core LOS gate, `pip*` lock semantics
  (current-position hits no longer lock; lock also requires the unclamped
  nose→PIP angle ≤ 35°), dashed current-centre→predicted-centre line, and the
  accepted first-order limitation. `README.md` only if controls/usage text
  mentions the sightline — otherwise leave untouched.

Wiring (in Batch 3's file): import `createPip` beside line 18, instantiate
beside line 50, and call `pip.sync(state, input)` beside `sightline.sync`
at line 437.

## Validation

1. `npm run typecheck`, `npm test`, `npm run build` — all green (project rule).
2. Manual (pointer-locked play):
   - Slow mine: PIP 2 sits just ahead of the mine; reticle on the mine's
     current body does **not** turn red or chirp; steering onto PIP 2 locks,
     and firing hits.
   - Dashing lancer / 60 u/s bolt: PIP 2 appears well ahead of the mover and
     stays while steering onto it (cone is vs predicted position).
   - Mover predicted behind the inner core: no PIP 2.
   - No mover in cone: no PIP 2, no lock.
   - Ship forward >35° from PIP 2: PIP 2 visible but reticle on it does not
     lock; locking engages after turning toward it.
   - `L` sightline: highlight appears only on PIP lock, not on current hits.
   - Touch mode: PIP inherits the existing `input.locked` gating of
     `updateAim`; no new touch handling.

## Out of scope

Quadratic intercept / iterative lead refinement; multiple PIP 2s; hysteresis
or sticky selection; bob-phase or growth-to-arrival prediction; per-bolt
(twin-offset) prediction sources; pickups and orbiting boss mines as targets.
