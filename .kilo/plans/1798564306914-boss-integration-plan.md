# Boss integration plan

## Goal
Add the `test.html` boss prototype to the real game: on every fourth wave
(4, 8, 12, …) a boss sphere spawns on the far side of the core cube, grows
like other enemies, orbits the core, and carries 2 mines (+1 per following
boss, max 16) orbiting it. Laser hits shrink the sphere and launch one
orbiting mine at the player; the final hit (no mines left) explodes the
sphere with a ship-sized explosion.

## Decisions (resolved with user)
- Shrink/expand: shrink linearly to 50% in 100 ms, expand back in **50 ms**.
  Laser hits during shrink/expand are **consumed with no effect** (laser
  spent, no launch, no damage). Total cycle 150 ms < 0.25 s fire interval.
- Core orbit: circular orbit at radius **14** from the core center
  (coreHalf 10 + boss radius 1.5 + 2.5 clearance), in a **random plane
  containing the spawn direction**, angular speed **0.35 rad/s, random
  sign**. Position computed from accumulated angle, never integrated.
- Launch timing: the mine is launched when the expand completes (sphere
  back at full size), not at shrink end.
- Boss blocks wave clear (like hunters); launched mines do **not** block
  (they are projectiles, like enemy bolts).
- Boss score: `bossScore` = 1000 on final kill only. Launched-mine laser
  kills award no score.
- Final explosion: new `ExplosionEvent` kind `'boss'`, ship-sized
  (90-particle burst, ship explosion audio params).
- Launched mines fly straight at `enemyBoltSpeed` (60), no arena bounce,
  deactivate on arena hit or `bossMineLife` (3.5 s) expiry. Hit radius
  `bossMineRadius * MINE_HIT_RADIUS_SCALE` (1.25), same as mines.
- Launch target: ship position + ship velocity × (distance / bolt speed)
  (lead by current velocity). Launched mine = first remaining orbiting
  mine (lowest pool index).
- Boss spawn position: dominant axis of the ship position at spawn time,
  opposite sign, at `±(coreHalf[axis] + 10)` on that axis, 0 on the other
  axes. Normally `(0, 0, -20)` (ship spawns at `(0, 0, 28)`).
- Mine orbit scheme ported from `test.html` `buildBoss`: hemisphere
  Fibonacci normals, `orbitCount = min(count, 8)`, speed
  `sign * (0.35 + 0.05 * orbitIndex)`, π phase offset for `i >= orbitCount`.
  Mine positions computed from boss `age` (frozen during growth/hold).
  Render-side tumble only (no sim spin state).
- Growth: `spawnAge` 0 → `bossRadius` over `mineGrowDuration` (1.0 s),
  anchored at spawn, frozen while `spawnHoldTimer > 0` (same as hunters).
  Laser hits while growing are consumed with no effect.
- Aim: `raycastAim` tests the boss sphere (current radius incl. scale)
  and launched mines; both report `aimHitBoss` so lasers converge on them.
- No new audio flags/voices; no README change (no new controls/flags).

## Config (`src/sim/config.ts`)
Add to `SimConfig` + `DEFAULT_CONFIG`:
`bossRadius: 1.5`, `bossMineRadius: 0.5`, `bossMineOrbitRadius: 2.5`,
`bossCoreOrbitRadius: 14`, `bossOrbitSpeed: 0.35`,
`bossShrinkDuration: 0.1`, `bossExpandDuration: 0.05`,
`bossMineLife: 3.5`, `bossScore: 1000`, `bossMaxMines: 16`.

## New sim module `src/sim/boss.ts`
- `BossMine`: `{ state: 'orbit' | 'launched' | 'inactive', position,
  velocity, life, orbitIndex, u, v, speed, phase }` (preallocated pool of
  `bossMaxMines`).
- `Boss`: `{ active, position, velocity, spawnAge, age, angle, orbitAxis,
  orbitU, orbitV, orbitSpeed, radius, scalePhase: 'idle' | 'shrinking' |
  'expanding', scaleTimer, mines: BossMine[] }`.
- `createBoss()`, `bossMineCountForWave(wave)` (0 unless `wave % 4 === 0`,
  else `min(2 + wave / 4 - 1, 16)`), `bossCurrentRadius(boss, config)`
  (growth interpolation × current scale), `bossCurrentScale(boss, config)`.
- `spawnBoss(state, config)`: always resets boss + all mines first; no-op
  (inactive) on non-boss waves. Spawn position / orbit plane / mine orbit
  params as decided above, using `state.rng` (call after `seedWaveRng` →
  `spawnWave` → `spawnHunters` so mine/hunter RNG order is untouched).
  Duplicate the small `randomUnit` helper locally (module-private in
  `enemies.ts`/`mines.ts`).
- `updateBoss(state, dt, config)`: early-return if inactive or
  `spawnHoldTimer > 0`. Growth phase: advance `spawnAge` only, stay
  anchored. Then advance `age`/`angle`, set position/velocity from the
  orbit circle, run the shrink→expand state machine (launch on expand
  completion), recompute orbiting mine positions from `age`, integrate
  launched mines (life/arena expiry). No allocations (use
  `state.scratch` tmp vectors).
- `checkLaserBossCollisions(state, config)`: laser point vs
  `bossCurrentRadius`. Laser always consumed. No effect while growing or
  in shrink/expand. Idle + mines remain → `shrinking`. Idle + no mines →
  deactivate boss + all mines, `recordExplosion(state, 'boss', …)`,
  `score += bossScore`.
- `checkLaserLaunchedMineCollisions(state, config)`: laser vs launched
  mine sphere; both deactivate, `recordExplosion(state, 'mine', …)`,
  no score.
- `checkLaunchedMineShipCollisions(state, config, god = false)`: first
  hit per step; mine inactive, `damageShip(state, config, god)`.

## Wiring
- `src/sim/game.ts`: `SimState.boss: Boss` (`createBoss()` in
  `createSimState`); `ExplosionEvent.kind` += `'boss'`. `resetSim`:
  deactivate boss, then `spawnBoss` after `spawnHunters`. Normal branch:
  `updateBoss` after `updateEnemies`; collisions after the hunter/mine
  checks (`checkLaserBossCollisions`, `checkLaserLaunchedMineCollisions`,
  `checkLaunchedMineShipCollisions`). Dying branch: `updateBoss` only
  (orbit + launched-mine motion, no collisions). Wave-clear gate: add
  `!state.boss.active`. `debugAdvanceWave`: `spawnBoss` after
  `spawnHunters`.
- `src/sim/mines.ts`: `recordExplosion` kind union += `'boss'`.
- `src/sim/input.ts`: `aimHitBoss: boolean` (init + `clearTransientInput`).
- `src/render/aim.ts`: `AimResult.bossHit`; `raycastAim` gains an optional
  `boss` param — test boss sphere at `bossCurrentRadius` and launched
  mines at `bossMineRadius * MINE_HIT_RADIUS_SCALE`; nearest hit wins.
- `src/main.ts`: create `createBossRenderer`, call `bossRenderer.sync(state)`
  in `frame` (both locked/unlocked branches); `updateAim` passes
  `state.boss` and sets `input.aimHitBoss`.
- `src/render/hud.ts`, `src/render/sightline.ts`: grep `aimHitMine` /
  `aimHitEnemy` and extend red/highlight conditions with `aimHitBoss`.

## Render `src/render/boss.ts` (new)
`createBossRenderer(scene, config)` → `{ sync(state) }`. Sphere:
`SphereGeometry(bossRadius, 24, 18)`, hull `0x1a051a` (opacity 0.55,
DoubleSide, depthWrite false) + orange `0xff8800` wireframe; scale =
`bossCurrentRadius / bossRadius` (growth + shrink/expand in one scale).
Mine pool of 16: `IcosahedronGeometry(bossMineRadius, 0)`, hull
`0x1a0505`, edges/spikes `0xff2244`, 6 axis spikes (cone recipe from
`src/render/mines.ts`). Visible when `boss.active` / mine not inactive.
Tumble rotation from `state.time` + index offsets (like mines renderer).
No prev-pose interpolation (orbit speeds are low).

## Particles / audio
- `src/render/particles.ts`: `BOSS_BURST = 90`, ship speed/life ranges
  (8–24, 0.8–1.5) for kind `'boss'`.
- `src/audio/soundMath.ts`: `explosionParams('boss')` = ship params
  (duration 1.9, noise 1000→55, subFreq 38, gain 0.8, subGain 0.7).
- `src/audio/sound.ts`: `playExplosion` kind union += `'boss'`.

## Tests (`src/sim/boss.test.ts`, new)
- `bossMineCountForWave`: 4→2, 8→3, 12→4, 40→16, 44→16 (cap), 5→0.
- `spawnBoss`: wave 4 with ship at spawn → active at `(0, 0, -20)`,
  `spawnAge` 0, 2 mines; wave 5 → inactive; determinism (full
  `seedWaveRng` → `spawnWave` → `spawnHunters` → `spawnBoss` twice →
  identical position/orbit params).
- Growth: radius at `spawnAge` 0 = `mineGrowStartRadius`, ≥1 s =
  `bossRadius`; `updateBoss` anchored during growth.
- Orbit: after growth, distance from origin stays `bossCoreOrbitRadius`
  over many ticks; angle advances by `orbitSpeed * dt`.
- Shrink/launch: laser on grown idle boss → consumed, phase `shrinking`;
  +0.1 s → `expanding`; +0.05 s → idle, one mine launched at
  `enemyBoltSpeed` toward the velocity-led ship position; orbit count −1.
- Hit during shrink/expand: consumed, phase unchanged, no extra launch.
- Final hit: no orbiting mines → boss inactive, `'boss'` explosion,
  `score += bossScore`.
- Launched mine: laser kill → both inactive, `'mine'` explosion, no
  score; ship hit → hull −1 + dying (god mode: no damage); life/arena
  expiry → inactive.
- Wave-clear gate (via `stepSim`): boss active + all mines/hunters
  inactive → wave does not advance; after boss death → advances.
- Run full suite; fix any existing wave-4 expectations in `game.test.ts`
  / `aim.test.ts` if the new spawn/aim param changes them.

## Docs
- `ARCHITECTURE.md`: new `## Boss` section after `## Hunter enemies`
  (spawn, orbit, mine scheme, shrink/launch, collisions, wave-clear
  gate, render/audio); brief mentions in Rendering/Sound if needed.

## Verification
- `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`.
- Browser: `#debug=4` (2 mines, orbit, shrink/launch, final explosion)
  and `#debug=8` (3 mines) at 1600×900, zero console errors.
