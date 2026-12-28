# Active Hunter Enemies — Implementation Plan

## Context

StarMines 3D: Vite + TypeScript + Three.js, fixed-timestep (`dt = 1/60`) sim decoupled from rendering. `src/sim/` is pure TypeScript (zero Three.js imports), mutable structs, out-param functions, zero allocations in `stepSim`/`render.sync` hot loops. `src/render/` reads sim state; `src/audio/` has pure `soundMath.ts` + WebAudio `sound.ts` with HRTF `PannerNode`s.

Current state (verified): waves spawn mines only via `spawnWave` (`src/sim/mines.ts`), called from `resetSim`, the wave-advance branch of `stepSim`, and `debugAdvanceWave` (`src/sim/game.ts`), always after `seedWaveRng`. `raycastAim` (`src/render/aim.ts`) tests mines + arena only. `ExplosionEvent.kind` is `'mine' | 'ship'` only. Ship damage is inline in `checkShipMineCollisions` (`src/sim/mines.ts:317`) — there is no shared `damagePlayer` helper. `quat.ts` has no `quatFromUnitVectors`.

## Decisions (resolved with user)

- **Counts / pools**: Skirmisher 1 on waves 4–11, 2 on waves ≥12. Lancer 1 on waves 8–15, 2 on waves ≥16. `enemyPoolSize = 4` (exact max 2+2), `enemyBoltPoolSize = 16`.
- **Spawn**: separate `spawnHunters(state, config)` called immediately after `spawnWave` at all 3 sites, after `seedWaveRng`. Deactivates all enemies + bolts first. Mine RNG order unchanged, so `spawnWave` tests and wave-N determinism hold. No `debug.ts` change — `#debug=4` / `#debug=8` work via `startWave`.
- **Skirmisher**: velocity steering at cruise 14 u/s; desired point = player + `normalize(hunter - player) * 22`; turn velocity vector toward desired direction by ≤ 1.8 rad/s × dt, preserve speed, integrate, `collideArenaSphere`. Orientation slerps toward velocity heading. Charge when dist ≤ 45, LOS clear (segment vs core AABB at exact `coreHalf`), cooldown ≤ 0: freeze velocity, turn toward player (≤ 1.8 rad/s), 0.35 s, then fire one bolt toward the player's position at the fire instant (no lead), cooldown 1.6 s. Initial cooldown 1.0 s.
- **Lancer**: drift steering toward player at 6 u/s, turn cap 1.0 rad/s, `collideArenaSphere`. Cooldown ≤ 0 and player alive → lock 1.0 s: velocity zeroed, `lockedTarget` = player position snapshot at lock start (no tracking), orientation turns toward `lockedTarget`. Then dash: velocity = `normalize(lockedTarget - position) * 48` u/s for 2.5 s; `collideArenaSphere` reflects velocity on outer/inner walls and the dash timer runs through bounces. Cooldown 3.0 s. Initial cooldown 1.0 s. No LOS/range gate on lock.
- **Hunter/bolt vs ship**: hunter dist < `shipRadius + hunter.radius` → ship damage, hunter deactivates, no score, no extra explosion. Bolt dist < `shipRadius + 0.5` → ship damage, bolt deactivates. Ship damage replicates `checkShipMineCollisions` semantics (see Task 1 extraction).
- **Hunter/bolt vs mine**: hunter dist < `hunter.radius + mineCurrentRadius * 1.25` (bobbed center) → mine deactivates, explosion kind `'mine'`, no score, no pickup, hunter survives unchanged. Bolt dist < `0.5 + mineCurrentRadius * 1.25` → same detonation, bolt deactivates. No friendly fire (bolts ignore hunters, hunters ignore each other).
- **Player laser**: vs hunter dist < `hunter.radius` (exact) → laser + hunter deactivate, score += 300/400, explosion kind `'hunter'`. Vs bolt dist < 0.5 → both deactivate, no score. Check order per laser: mine → hunter → bolt → pickup, first hit wins. Bolts spawn at nose (`position + heading * (radius + 0.5)`), despawn via `laserHitsArena`, life 3.5 s.
- **Wave-clear / hold**: wave-clear requires `!anyMineActive && !anyHunterActive`; active bolts do not block. `updateEnemies` runs after `updateMines` and early-returns while `spawnHoldTimer > 0` (timers frozen). Spawn placement: inside outer shrunk by `radius + 1`, outside core grown by `radius + 2`, ≥ 15 u from ship spawn, ≥ `hunter.radius + mine.radius + 2` from every active mine (full mine radius). Skirmisher initial velocity toward ship spawn at cruise speed; lancer initial velocity random unit × drift speed; orientation faces initial velocity.
- **Dying**: hunters/bolts keep updating during the death sequence (intentionally unlike player lasers, which freeze); ship-collision checks run only in the alive branch.
- **Aim**: `raycastAim(origin, dir, mines, enemies, config, out, result?)`; `rayEnemy` sphere test at `hunter.position`, exact `hunter.radius`; nearest hit wins. `AimResult.enemyIndex` (-1 default). `InputState.aimHitEnemy` / `aimHitEnemyIndex`. HUD reticle red when `aimHitMine || aimHitEnemy`. Lock chirp on either lock. Sightline highlights hunter sphere (`hunter.radius`, hunter color) when `aimHitEnemy`.
- **Audio**: `StepFlags.enemyBoltFired` + preallocated `StepFlags.enemyBoltPosition` (reset each step). `sound.ts` `step()` plays HRTF-panned bolt shot via new `enemyBoltShotParams()`. `sound.ts` `sync()` scans `state.enemies` for a lancer in lock and drives a continuous whine via new `lancerChargeWhineParams(progress)`, `progress = 1 - lockTimer / lockDuration`. `explosionParams` gains a `'hunter'` case. Mine detonations by hunters/bolts reuse the existing `'mine'` explosion scan.
- **Render**: new `src/render/enemies.ts`, pooled wireframe meshes (skirmisher diamond/dart crimson/magenta, lancer wedge hot orange/red) + pooled magenta bolt spheres (visual radius 0.5), **interpolated** between sim ticks like `src/render/lasers.ts` (prev positions/active + alpha). Faint warning-laser line from lancer to `lockedTarget` during lock (opacity ~0.25, `depthTest: false`). Skirmisher charge telegraph: pulse edge opacity during charge.
- **Config**: all tuning numbers in `SimConfig` (`src/sim/config.ts`), following existing naming (`skirmisherSpeed`, `skirmisherTurnRate`, `skirmisherChargeDuration`, `skirmisherCooldown`, `skirmisherFireRange`, `skirmisherMinDistance`/`skirmisherMaxDistance`, `lancerDriftSpeed`, `lancerTurnRate`, `lancerLockDuration`, `lancerDashSpeed`, `lancerDashDuration`, `lancerCooldown`, `enemyBoltSpeed`, `enemyBoltRadius`, `enemyBoltLife`, `skirmisherScore`, `lancerScore`, `skirmisherRadius`, `lancerRadius`, `enemyPoolSize`, `enemyBoltPoolSize`, `hunterSpawnGrace`).

## Tasks

### 1. Sim core: `src/sim/enemies.ts` (new) + `src/sim/game.ts` + `src/sim/config.ts` + `src/sim/quat.ts`

- Add `quatFromUnitVectors(out, from, to)` to `quat.ts` (handle parallel/antiparallel); unit test in `quat.test.ts` if present, else add one.
- Add all hunter config fields to `SimConfig` / `DEFAULT_CONFIG`.
- `enemies.ts` types: `EnemyKind = 'skirmisher' | 'lancer'`; `EnemyState = 'orbit' | 'charge' | 'drift' | 'lock' | 'dash'`; `Enemy { active, kind, position, velocity, orientation, state, timer, cooldownTimer, lockedTarget, radius, score }`; `EnemyBolt { active, position, velocity, life }`. Factories `createEnemies(poolSize)`, `createEnemyBolts(poolSize)`.
- `hasLineOfSight(a, b, coreHalf): boolean` — slab test against the core AABB; endpoint inside the core counts as blocked.
- `spawnHunters(state, config)`: deactivate all enemies/bolts; spawn per wave counts with rejection sampling (constraints above); initial velocity/orientation/cooldown per kind.
- `updateEnemies(state, dt, config)`: early-return if `spawnHoldTimer > 0`. Skirmisher orbit/charge and lancer drift/lock/dash state machines as decided; all movement via `collideArenaSphere`; orientation via `quatFromUnitVectors` + angle-capped `quatSlerp`. Firing sets `flags.enemyBoltFired` and `flags.enemyBoltPosition` (hunter position). Zero allocations — use preallocated scratch added to `SimScratch` in `game.ts`.
- Collision checks (entity-module pattern, like `checkLaserMineCollisions`): `checkLaserHunterCollisions`, `checkLaserBoltCollisions`, `checkShipHunterCollisions(state, config, god)`, `checkEnemyBoltShipCollisions(state, config, god)`, `checkHunterMineCollisions`, `checkEnemyBoltMineCollisions`. Mine checks use bobbed center + `mineCurrentRadius * MINE_HIT_RADIUS_SCALE`.
- Extract shared ship-damage helper from `checkShipMineCollisions` (e.g. `damageShip(state, config, god)` in `game.ts` or `ship.ts`): `recordExplosion(state, 'ship', ship.position, ship.velocity)`; if not god: `hull -= 1`, zero velocity, `dying = true`, `deathTimer = config.deathDelay`. Refactor `checkShipMineCollisions` to use it (existing `mines.test.ts` is the regression cover). Hunter/bolt ship checks call it; god mode still deactivates the hunter/bolt and records the explosion, but does not damage the ship.
- `game.ts`: `SimState` gains `enemies`, `enemyBolts`; `createSimState` initializes them from config pool sizes. `StepFlags` gains `enemyBoltFired: boolean` and `enemyBoltPosition: Vec3` (preallocated in the flags object). `ExplosionEvent.kind` becomes `'mine' | 'ship' | 'hunter'`. Call `spawnHunters` after `spawnWave` in `resetSim`, the `stepSim` wave-advance branch, and `debugAdvanceWave`. Alive-branch order: `integrateShip` → `updateLasers` → `updateMines` → `updateEnemies` → `checkHunterMineCollisions` → `checkEnemyBoltMineCollisions` → `checkLaserMineCollisions` → `checkLaserHunterCollisions` → `checkLaserBoltCollisions` → `checkLaserPodCollisions` → `checkShipMineCollisions` → `checkShipHunterCollisions` → `checkEnemyBoltShipCollisions` → `updatePickups` → wave-clear check (`!anyMineActive && !anyHunterActive`). Dying branch: add `updateEnemies`, `checkHunterMineCollisions`, `checkEnemyBoltMineCollisions` (no ship/laser checks). Reset `enemyBoltFired` at the top of `stepSim`.

### 2. Aim: `src/render/aim.ts`, `src/sim/input.ts`, `src/main.ts`, `src/render/hud.ts`, `src/render/sightline.ts`

- `raycastAim` gains `enemies` param (after `mines`) and `rayEnemy` sphere test; `AimResult` gains `enemyIndex`; both indices reset to -1 each call.
- `InputState` gains `aimHitEnemy` / `aimHitEnemyIndex`; `main.ts` sets them from the `AimResult` alongside the mine fields.
- HUD reticle red when `aimHitMine || aimHitEnemy`. Sightline highlights the hunter sphere when `aimHitEnemy` (pass `state.enemies` to `raycastAim` in its fallback).

### 3. Audio: `src/audio/soundMath.ts`, `src/audio/sound.ts`

- `soundMath.ts`: `enemyBoltShotParams()` (lower sweep than player laser), `lancerChargeWhineParams(progress)` (frequency/gain rising with progress), `explosionParams` `'hunter'` case.
- `sound.ts`: `step()` plays the bolt shot HRTF-panned at `flags.enemyBoltPosition` when `flags.enemyBoltFired`; lock chirp condition becomes `aimHitMine || aimHitEnemy`. `sync()` scans `state.enemies` for an active lancer in `'lock'` state and drives the continuous whine oscillator from `1 - timer / lancerLockDuration`; stops when none is locking.

### 4. Render: `src/render/enemies.ts` (new), `src/render/particles.ts`, `src/main.ts`

- `createEnemyRenderer(scene, config)`: pooled skirmisher/lancer wireframe meshes + pooled bolt spheres, interpolated between ticks (prev position/active + alpha, following `lasers.ts`); warning-laser line during lancer lock; charge opacity pulse for skirmisher.
- `particles.ts`: `'hunter'` explosion burst (e.g. 36 particles, distinct from mine/ship).
- Wire the renderer into `main.ts` alongside the other renderers.

### 5. Tests

- `src/sim/enemies.test.ts` (new): spawn counts per wave (4, 7, 8, 11, 12, 15, 16) and spawn constraints (bounds, core clearance, ≥15 u from spawn, mine separation); skirmisher orbit band + turn cap + charge/fire (LOS blocked by core, out-of-range, cooldown); lancer drift → lock snapshot (target does not track) → dash through wall bounce → cooldown; `hasLineOfSight` (clear, core-blocked, endpoint inside); hunter/bolt vs mine detonation (no score, no pickup, hunter survives); laser vs hunter (score 300/400, `'hunter'` explosion) and vs bolt; hunter/bolt vs ship (hull -1, dying, god respected); wave-clear blocked by active hunter, not by active bolt; `spawnHunters` deactivates previous hunters/bolts; determinism (same wave + seed → identical hunter layout).
- `src/audio/soundMath.test.ts`: `enemyBoltShotParams`, `lancerChargeWhineParams` monotonicity, `explosionParams('hunter')`.
- `src/render/aim.test.ts`: hunter hit, nearest-wins mine vs hunter, `enemyIndex` -1 on arena hit.
- `src/sim/game.test.ts`: `createSimState` pool sizes (`enemies` 4, `enemyBolts` 16).
- `src/sim/quat.test.ts`: `quatFromUnitVectors` (orthogonal, parallel, antiparallel).

### 6. Docs

- `ARCHITECTURE.md`: hunter entities, `enemies.ts` module, state machines, collision rules, aim/audio/render integration.
- `README.md`: hunter waves (4/8/12/16), `#debug=4` / `#debug=8` behavior.

## Validation

- `npm run typecheck`
- `npm test`
- `npm run build`
- Manual smoke (dev server): `#debug=4` spawns 1 skirmisher; `#debug=8` spawns 1 skirmisher + 1 lancer; `#debug=16` spawns 2 + 2; reticle turns red on hunter lock; lancer warning laser + rising whine during lock; hunter kill awards 300/400.

## Out of scope / implementer details

- Hunter-vs-hunter separation, enemy-bolt-vs-hunter friendly fire: none (decided).
- Exact config value names and `EnemyState` field layout: follow existing conventions (listed above as guidance).
- Bolt visual color: magenta sphere (decided); hunter mesh vertex layouts: follow `ship.ts`/`mines.ts` wireframe patterns.
