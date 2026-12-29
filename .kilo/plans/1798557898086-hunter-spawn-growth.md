# Hunter spawn growth (like mines)

## Goal

Hunters spawned by `spawnHunters` grow in place from a tiny radius to full
size on a new wave, mirroring mine growth, instead of appearing at full
size and moving immediately.

## Resolved decisions

- **Anchored until grown.** While growing, a hunter stays at its spawn
  position: no orbit/drift/dash/charge/lock, no bolts. Growth advances
  only after the fanfare `spawnHoldTimer` expires (same as mines), and
  the crossing tick (the tick `spawnAge` reaches `mineGrowDuration`)
  resumes behaviour that same tick, mirroring `updateMines`.
- **Reuse the mine curve.** Linear interpolation from
  `config.mineGrowStartRadius` (0.1) to the kind's full radius
  (`skirmisherRadius` 1.4 / `lancerRadius` 1.7) over
  `config.mineGrowDuration` (1.0 s). No new config fields.
- **Current radius everywhere.** `Enemy.radius` stays the full-size
  target (like `Mine.radius`); a new `enemyCurrentRadius()` drives
  collisions, aim, sightline, bolt spawn offset, arena bounce, and
  render scale. Growing hunters are hard to hit and barely lethal.
- **Grace frozen until grown.** `hunterSpawnGrace` (`cooldownTimer`)
  still only ticks inside hunter behaviour, so it is frozen during the
  hold and growth. Effective no-attack window on a wave >= 2 is
  ~2 s hold + 1 s growth + 2.5 s grace. No change to cooldown handling.

## Current state (evidence)

- Mines: `Mine.spawnAge` (`src/sim/mines.ts:28`), `mineCurrentRadius`
  (`src/sim/mines.ts:53-59`), `spawnWave` sets `spawnAge = 0`
  (`src/sim/mines.ts:174`), `updateMines` freezes growth during
  `spawnHoldTimer` and anchors growing mines (`src/sim/mines.ts:215-238`).
- Hunters: `Enemy` has no `spawnAge` (`src/sim/enemies.ts:14-26`);
  `spawnHunters` sets full `radius` instantly (`src/sim/enemies.ts:243`);
  `updateEnemies` early-returns only on `spawnHoldTimer > 0`
  (`src/sim/enemies.ts:584-596`) and otherwise moves hunters at once.
  `enemy.radius` is used at `src/sim/enemies.ts:414-416` (bolt offset),
  `:479`, `:534`, `:561` (arena bounce), `:618` (hunter-mine),
  `:664` (laser-hunter), `:710` (ship-hunter); render scale at
  `src/render/enemies.ts:132-134`; aim at `src/render/aim.ts:70`;
  sightline highlight at `src/render/sightline.ts:129`.
- `game.ts` already sets `spawnHoldTimer` on wave clear, `resetSim`
  (wave >= 2), and `debugAdvanceWave` — no `game.ts` change needed.

## Implementation tasks

1. **`src/sim/enemies.ts` — state and helper**
   - Add `spawnAge: number` to `Enemy` (comment: seconds since
     `spawnHunters`; `Infinity` = fully grown / never spawned / manually
     placed). Initialise to `Number.POSITIVE_INFINITY` in
     `createEnemies`.
   - Add exported `enemyCurrentRadius(enemy, config)`, mirroring
     `mineCurrentRadius`: return `enemy.radius` when
     `config.mineGrowDuration <= 0` or `spawnAge >= duration`; otherwise
     linear interpolation from `config.mineGrowStartRadius` to
     `enemy.radius`, clamped to `[0, 1]`.
   - In `spawnHunters`, set `enemy.spawnAge = 0` alongside
     `enemy.radius = radius`. Keep the initial velocity/orientation
     assignment as-is (used once grown, like mine drift velocity).

2. **`src/sim/enemies.ts` — growth gate in `updateEnemies`**
   - Keep the existing `spawnHoldTimer > 0` early return (bolts and
     hunters frozen during the fanfare).
   - After `updateBolts`, per active enemy: if
     `enemy.spawnAge < config.mineGrowDuration`, advance
     `enemy.spawnAge += dt` and `continue` (skip behaviour) when still
     below the duration; fall through to the kind dispatch on the
     crossing tick. `Infinity` naturally skips the gate.
   - Replace `enemy.radius` with `enemyCurrentRadius(enemy, config)` in
     `fireSkirmisherBolt` (offset), the three `collideArenaSphere`
     calls in `updateSkirmisher`/`updateLancer`,
     `checkHunterMineCollisions`, `checkLaserHunterCollisions`, and
     `checkShipHunterCollisions`. (Arena-bounce sites are only reached
     once grown, but use the helper for correctness.)

3. **Render / aim consumers**
   - `src/render/enemies.ts`: scale by
     `enemyCurrentRadius(enemy, config) / kindRadius` instead of
     `enemy.radius / kindRadius`.
   - `src/render/aim.ts`: `rayEnemy` takes `config` and uses
     `enemyCurrentRadius(enemy, config)` (update its call site).
   - `src/render/sightline.ts`: hunter highlight scale uses
     `enemyCurrentRadius(enemy, config)`.

4. **Tests**
   - `src/sim/enemies.test.ts`: set `spawnAge = Infinity` explicitly in
     `placeEnemy` (pool slots may retain `0` from a prior `spawnHunters`
     in the same test). Add: spawned hunters have `spawnAge === 0` and
     `enemyCurrentRadius` equals `mineGrowStartRadius`; growth is linear
     and anchored (position/velocity/state unchanged, no bolts) over
     30 ticks, full size after 60 ticks, behaviour resumes on the
     crossing tick; `spawnAge` frozen while `spawnHoldTimer > 0`;
     laser and ship collisions use the current radius (a hit inside the
     full radius but outside the growing radius misses; a growing
     hunter at the ship does not damage it).
   - `src/render/aim.test.ts`: growing hunter (`spawnAge: 0`) is missed
     by a ray 0.5 u off-axis that would hit at full radius, and hit
     dead-centre. Existing `makeEnemy` relies on the `Infinity`
     default from `createEnemies` — keep it that way.
   - Existing spawn-schedule / placement / grace tests must still pass
     unchanged (`radius` remains the full-size target).

5. **Docs** (per `AGENTS.md`)
   - `ARCHITECTURE.md` hunter section: note spawn growth (curve, anchor,
     hold freeze, current-radius collisions/aim) and fix the
     "tests hunters at exact `enemy.radius`" line.
   - `README.md` hunter paragraph: one sentence that hunters grow in
     place like mines.

## Out of scope

- New hunter-specific growth config, per-kind durations, or growth
  during the fanfare hold.
- Hunter growth sound (mine-growing voice stays mine-only).
- `game.ts`, `config.ts`, and spawn placement / `hunterCount` schedule
  changes.

## Risks / failure modes

- Missing a `enemy.radius` consumer (grep `enemy\.radius` after the
  change; only `spawnHunters` assignment, `createEnemies` init, and
  test helpers should remain).
- A test helper leaving `spawnAge = 0` on a manually placed enemy,
  silently freezing it — hence the explicit `Infinity` in `placeEnemy`.
- Growth advancing during `state.dying`: `stepSim` calls
  `updateEnemies` in the dying branch, so growing hunters advance
  there too — consistent with mines, which also update during dying.

## Validation

- `npm run typecheck`
- `npm test`
- `npm run build`
