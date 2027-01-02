# StarMines 3D — Architecture

## Overview
Vite + TypeScript + Three.js 6DoF arena shooter (Omega Race-inspired).
Neon wireframe aesthetic. Fixed-timestep simulation decoupled from rendering.

## Layering
- `src/sim/` — pure TypeScript, zero Three.js imports. All physics, quaternion
  orientation, AABB wall/core bounce, proximity/flash, lasers, mines, waves.
  Mutable `{x,y,z}` / `{x,y,z,w}` structs with out-param functions; no
  allocations in `stepSim` hot loop (preallocated `SimState.scratch`, pools).
- `src/input/` — DOM/pointer-lock → `InputState` only. No physics.
  `PointerLockInput` handles keyboard/mouse; `TouchInput`
  (`src/input/touchInput.ts`) handles touch/pen pointers alongside it,
  writing the same boolean `InputState` and gimbal cursor so the sim,
  HUD, and sound need no touch-specific paths. The first tracked touch
  sets `input.locked = true` (reusing the pointer-lock activation, so
  the sim loop, aim convergence, HUD, and pause overlay work
  unchanged) and `input.touchMode = true` (hint text only). Pointers
  are tracked per `pointerId` by screen half: the left half is a
  digital stick anchored at touch-down (`applyTouchStick` in
  `src/sim/input.ts`, 12 px deadzone, both axes independent), and
  releasing it clears the stick booleans and sets `brake = true`
  until the next left touch; the right half feeds drag deltas into
  `applyAimDelta` at `TOUCH_AIM_SENSITIVITY`, and a tap
  (`isTap`: < 250 ms and < 12 px) pulses `firing` for 50 ms while
  dragging never fires. A second pointer on an occupied half is
  ignored, and game-over touches are left untracked so `main.ts`
  resets on its own `pointerdown` listener. A minimal stick
  origin/knob indicator (`#touch-stick-base`/`#touch-stick-knob`)
  shows only while the left half is held.
- `src/render/` — reads `SimState`, updates Three.js meshes/pools. No physics.
- `src/audio/` — zero-dependency WebAudio synthesis only. Reads
  `SimState`/`InputState`, no Three.js, no physics. Pure effect
  parameters live in `soundMath.ts` (Node-testable); `sound.ts` turns
  them into oscillators/filters.
- `src/main.ts` — fixed-step accumulator (`dt = 1/60`, frame delta clamped
  to `0.05s`), debug mode from a `#debug` URL hash (`src/sim/debug.ts`:
  `parseDebugHash` — start wave N, `god` (mine hits never damage the
  ship), `dual` (permanent twin bolts); `resetSim` takes a start wave,
  `stepSim` takes the debug flags, and `debugAdvanceWave` spawns the
  next wave on KeyN), pointer-lock pause plus auto-pause on `visibilitychange`
  hidden / window `blur` / `pagehide` (touch never unlocks, so this
  clears transient inputs via `clearTransientInput` and drops tracked
  touch pointers via `TouchInput.releaseAll()`; resume needs a click
  or touch), render sync, sound `step()` per sim
  tick and `sync()` per frame. Also wires the top-right fullscreen button
  (document-element fullscreen, icon synced only from `fullscreenchange`,
  hidden while pointer-locked since the cursor is hidden and it is
  unreachable).

## Arena
Outer box half-extents ±40, solid inner core ±10, ship radius 1.2.
Single-step clamp + reflect on every penetrated axis (restitution 1.0),
`flash = 1` on hit faces, decaying `exp(-3·dt)`. Proximity per face:
smoothstep over 12 u warning range from ship surface. 12 faces total.
On a bounce, `collideArenaSphere` also records the clamped impact
position in the face's preallocated `flashPoint` (last hit wins; corner
hits set each face's own point) and resets `flashAge` to 0. Laser hits
on outer faces are recorded separately by `recordLaserImpact` (called
from `updateLasers` with the pre-move position) as `laserFlash = 1`
plus the exact ray-plane `laserFlashPoint` — outer axes only, so core
hits and life expiry flash nothing, and bounce `flash`/`flashPoint`
are untouched. Both flashes decay in `stepSim` via `ageFlashes`
(`flash` at `exp(-3·dt)`, `laserFlash` at `exp(-6·dt)`), which also
increments `flashAge` until the ripple fade envelope
`exp(-rippleFadeRate · age)` drops below 1% (`ln(100) / rippleFadeRate`,
~2.3 s at 2.0/s), well past the front reaching `flashRadius`;
`ageFlashes` runs in the `dying` branch too, so mine bounces ripple
during the death hold instead of freezing. Outer-wall bounces render
as an expanding ripple (see Rendering): `rippleIntensity(d, age,
speed, width, maxRadius, fadeRate)` in `src/sim/arena.ts` is a Gaussian
ring front at `r = age · rippleSpeed` (24 u/s, half-width
`rippleWidth` 2.5 u) scaled by the `exp(-rippleFadeRate · age)`
envelope, plus a fading interior trail, 0 beyond `flashRadius = 8`.
There is no cutoff once the front passes `flashRadius`: the Gaussian
recedes and the envelope dims, so the ripple fades out instead of
vanishing. Core faces keep the scalar `flash` emissive
glow (no ripple). Laser impacts flash the single grid cell containing
`laserFlashPoint` (render only; no radius).

## Flight
Local-axis thrust (W/S 30, strafe/up 22 u/s²), no passive drag.
Pitch/yaw 2.2 rad/s, roll 3.0 rad/s. Steering is a virtual gimbal
cursor (`InputState.aimX`/`aimY` in `[-1, 1]`, unit-circle clamped,
`cursorSensitivity` 0.0025 px⁻¹ in `src/sim/input.ts`): mouse motion
moves the cursor, and the ship turns proportionally to its offset
(`aimX` → yaw, `aimY` → pitch), with a 0.06 deadzone rescaled to
`[0, 1]`. The cursor persists across sim steps (it is a position, not
a per-frame delta) and resets on pointer-lock change.
Space brake: `v *= exp(-4·dt)`. Auto-level (T, off by default) damps roll
toward world-up only. Forward = local -Z.

## Mines & waves (M2)
`src/sim/mines.ts`: pooled mines (16) with slow drift (1–3 u/s) and a
sinusoidal bob. `spawnWave` rejection-samples positions inside the outer
box shrunk by radius+1, outside the core grown by radius+2, and ≥15 u
from the spawn point (`config.spawnPosition`, not the ship's current
position) (200 attempts, then a deterministic corridor fallback).
Wave composition is data-driven: `src/sim/waves.ts`
`getWaveSpec(wave, config = DEFAULT_CONFIG)` returns a pure, RNG-free
`WaveSpec` (`mineCount`, `goldCarrierMin`/`goldCarrierMax`, `hunters`
in pool order, `boss: BossSpec | null`, `bossOnly`); `spawnWave`,
`spawnHunters`, and `spawnBoss` all read it. `getWaveSpec` clamps
`wave` to `Math.max(1, Math.floor(wave))`, `mineCount` to
`config.minePoolSize`, hunters to `config.enemyPoolSize`, and
`boss.mineCount` to `config.bossMaxMines`. Gold-carrier count is
rolled in `spawnWave` after placement as
`goldCarrierMin + floor(rng.next() * (max - min + 1))` (no RNG draw
when `min === max`). Hand-authored waves 1–16 (hunters: skirmishers
first, then lancers):

| Wave | Mines | Gold | Hunters | Boss |
|---|---|---|---|---|
| 1 | 5 | 0 | — | — |
| 2 | 6 | 1 | — | — |
| 3 | 8 | 1–2 | — | — |
| 4 | 0 (boss-only) | 0 | — | 4 mines, `standard` |
| 5 | 8 | 1–2 | 1× skirmisher T1 | — |
| 6 | 8 | 1–2 | 1× lancer T1 | — |
| 7 | 8 | 1–2 | 1× skirmisher T1, 1× lancer T1 | — |
| 8 | 0 (boss-only) | 0 | — | 6 mines, `twinSalvo` |
| 9 | 9 | 1–2 | 1× skirmisher T2 | — |
| 10 | 9 | 1–2 | 1× lancer T2 | — |
| 11 | 9 | 1–2 | 1× skirmisher T2, 1× lancer T2 | — |
| 12 | 0 (boss-only) | 0 | — | 8 mines, `enraged` |
| 13 | 10 | 1–2 | 1× skirmisher T3, 1× lancer T2 | — |
| 14 | 10 | 1–2 | 1× skirmisher T2, 1× lancer T3 | — |
| 15 | 10 | 1–2 | 1× skirmisher T3, 1× lancer T3 | — |
| 16 | 0 (boss-only) | 0 | — | 10 mines, `enragedTwinSalvo` |

Waves 17+: every 4th wave (`wave % 4 === 0`, ≥16) is boss-only with
no mines or hunters and an `enragedTwinSalvo` boss of
`min(config.bossMaxMines, 10 + 2 * ((wave - 16) / 4))` mines
(20: 12, 24: 14, 28+: capped at `bossMaxMines` 16 by default).
Other 17+ waves have 12 mines, gold 1–2, and hunters by `wave % 4`:
`%4 === 1` → skirmisher T3, skirmisher T2, lancer T3, lancer T2;
`%4 === 2` → skirmisher T2, skirmisher T3, lancer T2, lancer T3;
`%4 === 3` → all Tier 3 (2× skirmisher T3, 2× lancer T3).
Boss-only waves spawn 0 mines, so `spawnWave`'s placement and gold
blocks are skipped; the wave still cannot clear until the boss is
inactive (see Boss).
Spawned mines grow in place from `mineGrowStartRadius` (0.1) to full
size (`mineRadius` 1.6) linearly over `mineGrowDuration` (1 s):
`spawnAge` advances in `updateMines`, which freezes drift/bob/bounce
until full size, and `mineCurrentRadius` drives collisions, aiming,
and the render scale (geometry built at full size, group scaled by
current/full).
Mines bounce elastically off arena faces via `collideArenaSphere`.
Laser–mine is point-vs-sphere at the bobbed center
(`position + bobAxis * sin(bobPhase) * MINE_BOB_AMPLITUDE`) with the
visual hit radius `mineCurrentRadius * MINE_HIT_RADIUS_SCALE` (1.25×, the
spike-tip reach; the current, growing radius while spawning): +100
score, both deactivate. Ship–mine is sphere–sphere (ship radius +
visual mine radius) at the same bobbed center: first hit per step
only, hull −1, mine deactivated, ship respawned; hull ≤ 0 sets
`gameOver`. When all mines and hunters are inactive, the boss is
inactive, and not game over, `stepSim` advances `wave` and spawns
the next wave — so a boss-only wave (0 mines) still requires the
boss to die.
`resetSim` respawns the ship and spawns wave 1; `createSimState`
starts at wave 0 with an inactive pool (the first `stepSim` spawns
wave 1). Mine placement uses a seeded mulberry32 RNG
(`src/sim/rng.ts`, `SimState.rng`) for deterministic tests. Before
every wave spawn, `seedWaveRng` reseeds `state.rng` from
`config.initialSeed` (42) plus a per-wave `Math.imul` mix of
`state.wave` at each spawn call site (`resetSim`, `stepSim`
wave-advance, `debugAdvanceWave`), so wave N's layout is identical
whether reached by playing from the beginning or via `#debug=N`.
Spawn shield: `ShipState.spawnShieldTimer`, `shieldFlashTimer`,
and `spawnShieldPending` (all `0`/`false` in `createSimState`)
guard the ship for `config.spawnShieldDuration` (2 s) after
spawning, with `spawnShieldRadius` 2.2,
`spawnShieldFlashDuration` 0.25, `spawnShieldFadeDuration` 0.5
for the render fade, and `spawnShieldYScale` 0.6 for the render
flattening along ship-local Y. Neither arming site sets the timer
immediately: `respawnShip` (covering the initial `resetSim` and
death-`deathTimer` expiry) and the end of `spawnHunters` (covering
`resetSim`, `stepSim` wave-advance, and `debugAdvanceWave`) each
clear `spawnShieldTimer` to `0` and set `spawnShieldPending =
true` (`respawnShip` also clears `shieldFlashTimer`; `spawnHunters`
thus clears any still-running shield). `stepSim` arms a pending
shield only in the normal path, after `updateMines` (which
decrements/clamps `spawnHoldTimer` and resumes mine growth on the
crossing step) and before the collision checks: when
`spawnShieldPending && spawnHoldTimer <= 0`, pending clears and
`spawnShieldTimer` is set to `spawnShieldDuration`. On initial
load the sim does not step until the first click/touch locks
input, so the shield starts on the first input step; on wave
advance it starts on the same step the fanfare hold expires and
targets resume growing (not during the fanfare). A death respawn
only pends, then arms on the next normal step (the dying branch
does not arm). `stepSim` computes
`shieldActive = state.ship.spawnShieldTimer > 0` once before the
collision checks, passes it as `shielded` to all four
`damageShip` callers (mine, hunter, enemy bolt, launched mine),
then decrements `shieldFlashTimer` and — only while
`spawnHoldTimer <= 0` — `spawnShieldTimer`, after the collision
checks and before `updatePickups`. `damageShip(..., shielded)`
sets `shieldFlashTimer` to `spawnShieldFlashDuration` and returns
before `recordExplosion`: the attacker is still consumed by the
caller, but there is no `'ship'` explosion, hull, velocity, or
`dying` change, and `shielded` takes precedence over the debug
`god` flag.

## Hunter enemies
`src/sim/enemies.ts`: pooled active hunters (pool of 4, bolts pool of 16)
spawned by `spawnHunters` immediately after `spawnWave` at every wave
spawn site (`resetSim`, `stepSim` wave-advance, `debugAdvanceWave`),
after `seedWaveRng`, so mine layout/RNG order is unaffected.
`spawnHunters` drives counts and kinds from
`getWaveSpec(state.wave, config).hunters` in spec order
(skirmishers first, then lancers; see the wave table above), and
sets each hunter's `tier: HunterTier` (1 | 2 | 3). Scores use
`TIER_SCORE_MULTIPLIER` (×1 / ×1.5 / ×2, via `Math.round` on the
base 300 skirmisher / 400 lancer: 300/450/600 and 400/600/800).
Tier 1 spawns with `coreDestroyed = true`, so the first laser hit
kills it outright; Tier 2/3 spawn with `coreDestroyed = false` and
take the two-hit path (first hit destroys the core, second kills).
Only Tier 3 leads: the skirmisher bolt and the lancer lock target
use `computeLeadTarget` (`src/sim/vec3.ts`, out-param, zero
allocation) — see below. Tier 1/2 keep point aim. Placement
rejection-samples (200 attempts, deterministic corridor fallback)
inside the outer box shrunk by radius+1, outside the core grown by
radius+2, ≥15 u from spawn, clear of active mines, on the opposite
side of the arena from the spawn point (`dot(pos, spawnPosition) < 0`)
with the inner core blocking line-of-sight to the spawn point
(`hasLineOfSight` false), so no hunter can charge or lock on at wave
start; the fallback scans the corridor points for the first satisfying
the same constraints. Spawn grace (`hunterSpawnGrace` 2.5 s) before
either kind can attack. Hunters grow in place like mines: `spawnHunters`
sets `spawnAge = 0` and `enemyCurrentRadius` interpolates linearly from
`mineGrowStartRadius` (0.1) to the kind's full `radius` over
`mineGrowDuration` (1.0 s); while growing, `updateEnemies` anchors the
hunter at its spawn position (no movement, bolts, or grace ticking) and
resumes behaviour on the crossing tick, with growth frozen while
`spawnHoldTimer > 0`. Collisions, aim, sightline, bolt spawn offset,
arena bounce, and render scale all use the current radius, so growing
hunters are hard to hit and barely lethal.
Skirmishers (radius 1.4, base +300) steer at cruise 14 u/s toward a ring
point at the mean orbit distance (22 u) from the ship, then charge
when within `skirmisherFireRange` (45 u) with line of sight
(`hasLineOfSight`: segment vs core AABB at exact `coreHalf`): freeze,
turn toward the ship for `skirmisherChargeDuration` (0.35 s), and fire
one bolt. Tier 1/2 aim at the ship's position at fire instant (no
lead); Tier 3 aims with `computeLeadTarget` from the bolt's spawn
position, leading by the ship's velocity at `config.enemyBoltSpeed`.
Lancers (radius 1.7, base +400) drift at 6 u/s toward the ship, then
lock (velocity zeroed) for `lancerLockDuration` (1.0 s) and dash at
48 u/s for `lancerDashDuration` (2.5 s) through bounces. On lock
entry, Tier 1/2 freeze the ship's current position as `lockedTarget`;
Tier 3 sets it with `computeLeadTarget` from the lancer's position,
leading by the ship's velocity at `config.lancerDashSpeed`. Enemy bolts
(60 u/s, 3.5 s life) move before hunters each tick, so a bolt fired
this tick moves next tick. `updateEnemies` early-returns while
`spawnHoldTimer > 0` (fanfare hold). Collisions: laser–hunter
(point-vs-sphere at the current radius: Tier 1 spawns
`coreDestroyed`, so its first hit deactivates it and awards +score
directly; Tier 2/3 take two hits — first hit sets `coreDestroyed`,
records a `'hunter'` explosion with no score and the hunter stays
active and fighting; second hit deactivates it and awards +score),
laser–bolt (both
spent, no score), bolt–ship and ship–hunter (first hit per step,
shared `damageShip` path, god mode deactivates the hunter/bolt only),
hunter–mine (mine destroyed, hunter survives), bolt–mine (both
spent). Aiming (`raycastAim`) tests hunters at their current growing
radius (`enemyCurrentRadius`) and reports `AimResult.enemyIndex`; the HUD reticle
turns red and the sightline highlights only on a PIP lock
(`input.pipLocked`, see PIP 1/PIP 2 below), not on a raw hit on the hunter's
current position. Rendered by
`src/render/enemies.ts` (pooled wireframes, orange skirmishers as
discs with a front dome and 12 rim spikes, magenta lancers as
half-radius spheres with 8 cube-corner spikes, magenta bolts; the
core meshes — lancer hull/wireframe, skirmisher dome/dome wireframe —
are hidden once `coreDestroyed`, leaving rim and spikes visible).
Tier 3 only: a white (`0xffffff`) inner elite core (ball radius ×0.25
sphere / disc dome-size sphere, visible only while
`tier === 3 && !coreDestroyed`) plus a gold (`0xffd700`) halo ring
(`RingGeometry` radius ×1.15 to ×1.35, visible whenever a Tier-3
hunter is active, so it persists after the first hit); and, for
Tier-3 lancers in `lock` only, a pooled dashed gold lock line
(`THREE.LineDashedMaterial`, dash 1 / gap 0.7) from the interpolated
hunter pose to `enemy.lockedTarget`, refreshed with
`computeLineDistances()`. Tier 1/2 visuals are unchanged.
Positions/orientations interpolated
between sim ticks from previous-tick snapshots in `main.ts`; hunter
explosions burst 48 particles in `src/render/particles.ts`. Audio:
hunter explosion params, enemy-bolt shot (`flags.enemyBoltFired`),
and a hunter proximity alarm (`hunterAlarmParams`, nearest active
hunter via `nearestEnemyCenter`) in `src/audio/soundMath.ts` /
`src/audio/sound.ts`.

## Boss
`src/sim/boss.ts`: a single boss sphere (`state.boss`, one instance, not
pooled) spawned by `spawnBoss` immediately after `spawnHunters` at every
wave spawn site (`resetSim`, `stepSim` wave-advance, `debugAdvanceWave`),
after `seedWaveRng`, so mine/hunter layout and RNG order are unaffected.
It appears only on waves divisible by 4 (4, 8, 12, 16, …) — every
boss wave is boss-only (`getWaveSpec().bossOnly`, 0 mines, 0 hunters),
on the far side of
the core cube from the spawn point (`dot(pos, spawnPosition) < 0`), at
distance `bossCoreOrbitRadius` (22) from the core center. It grows in place
like mines/hunters: `bossCurrentScale` interpolates linearly from
`mineGrowStartRadius` (0.1) to `bossRadius` (1.5) over `mineGrowDuration`
(1.0 s), and `updateBoss` anchors it at its spawn position while growing.
The boss mines grow the same way, from `mineGrowStartRadius` (0.1) to
`bossMineRadius` (0.5), and their orbit radius expands linearly from 0 to
`bossMineOrbitRadius` (2.5) over the same `mineGrowDuration`, with
`boss.age` frozen until growth completes.
Once grown it orbits the core on a circle of radius 22 in a random plane
containing the spawn direction (random unit normal perpendicular to the
spawn direction, angular speed 0.35 rad/s, random sign); the position is
computed from the accumulated angle, never integrated, so it cannot drift
or tunnel. The radius must exceed the cube corner distance
(`coreHalf * sqrt(3)` ≈ 17.32) plus the orbiting-mine extent
(`bossMineOrbitRadius` 2.5 + `bossMineRadius` 0.5), otherwise the orbit
passes through the cube near its corners; 22 keeps the boss center at
least 4.68 from the cube in the worst (body-diagonal) direction. The boss blocks wave clear like hunters (the `stepSim` wave-clear
check requires `!state.boss.active`); launched mines do not block
(they are projectiles), and a boss-only wave's 0 mines do not clear
it either. Orbiting-mine count and behavior come from
`getWaveSpec(state.wave, config).boss` (`bossMineCountForWave`
delegates to it, capped at `bossMaxMines` 16): wave 4 — 4 mines,
`standard`; wave 8 — 6, `twinSalvo`; wave 12 — 8, `enraged`;
wave 16 — 10, `enragedTwinSalvo`; 17+ boss waves (every 4th) —
`enragedTwinSalvo` with
`min(config.bossMaxMines, 10 + 2 * ((wave - 16) / 4))` mines.
The boss carries that many orbiting mines in a pool of 16
`BossMine`s, each orbiting the boss at `bossMineCurrentOrbitRadius` in its
own random plane at 1.2–2.0 rad/s, positioned from `phase + speed * boss.age`;
the initial `phase` is chosen by a deterministic greedy max-min search (64
candidates, pool order, first-wins ties) so mines start maximally separated
in 3D. A laser
hit on the sphere (point-vs-sphere at `bossCurrentRadius`) starts a
shrink/expand cycle: shrink linearly to 50% over `bossShrinkDuration`
(0.1 s), then expand back over `bossExpandDuration` (0.05 s); hits during
the cycle are consumed with no effect. When the expand completes, the
first remaining orbiting mine launches at the ship, leading it by its
current velocity via `computeLeadTarget` (`src/sim/vec3.ts`, distance
measured from the mine's actual orbiting position, guarded against
`enemyBoltSpeed <= 0`). Behaviors differ on that launch: `standard`
and `enraged` launch one mine; `twinSalvo` and `enragedTwinSalvo`
launch two, the second only if another orbiting mine remains: the
first mine is unrotated and velocity-led from its own position, and
the second reuses the same led direction rotated by a deterministic
`config.bossTwinSalvoSpreadMin`–`config.bossTwinSalvoSpreadMax`
(12°–18°) spread derived from its pool index, in the plane spanned
by the led direction and the player's lateral velocity component
(boss orbit tangent fallback), covering the dodge lane. On a twin behavior, each laser
hit that starts a shrink flips `boss.orbitSpeed`'s sign (magnitude
preserved). On an enraged-kind behavior (`enraged` /
`enragedTwinSalvo`, gated by behavior rather than the runtime
`enraged` flag), such a hit additionally rotates the orbit plane by
`config.bossEnragedHitPlaneRotation` (30°) around the current radial
direction (normalized `boss.position`), rotating `orbitU` / `orbitV`
/ `orbitAxis` together so the basis stays orthonormal and the boss
position is preserved at the same `angle`; rotations are cumulative
and twin-only bosses reverse without rotating. On `enraged`/`enragedTwinSalvo`, once the orbiting count
first falls below 50% of the initial count
(`orbiting * 2 < initialMineCount`), `orbitSpeed` is multiplied by
`config.bossEnrageMultiplier` (1.6) once (`enraged` flag). Once
enraged, the boss also shoots the player with tier 3 skirmisher
logic: while `scalePhase` is `idle`, within `skirmisherFireRange`
(45) with clear line of sight through the core and not dying, it
charges for `skirmisherChargeDuration` (0.35 s) while still
orbiting, then fires a velocity-led bolt into the shared
`state.enemyBolts` pool from `bossCurrentRadius + 0.5` along the
provisional ship direction (aim computed from the spawn point via
`computeLeadTarget`, fallbacks `boss.velocity` then `(0, 0, -1)`),
cooling down for `skirmisherCooldown` (1.6 s); a charge is
cancelled if a shrink starts, and non-enraged bosses never shoot.
Launched
mines fly straight at `enemyBoltSpeed`
(60), do not bounce, and deactivate on arena hit or `bossMineLife`
(3.5 s) expiry; they damage the ship on contact (hit radius
`bossMineRadius * MINE_HIT_RADIUS_SCALE`, 1.25) via the shared
`damageShip` path. A laser hit on a launched mine deactivates both with
no score. Supply: after growth (frozen during `spawnHoldTimer` and
growth, like orbiting/enrage), every `config.bossSupplyInterval`
(14 s, from `spec.boss.supplyInterval`) the boss ejects one
gold-carrier mine from its position with its velocity into the
`state.mines` pool (max 1 active supply mine, tracked by
`supplyMineIndex`); killing it clears the slot, and `deactivateBoss`
auto-deactivates it on boss death. When a laser hit lands with no orbiting mines left, the boss
dies: it deactivates, records a `'boss'` explosion at its position with
its velocity, and awards `bossScore` (1000) — the only boss score.
Aiming (`raycastAim`) tests the boss sphere at `bossCurrentRadius` and
launched mines at `bossMineRadius * MINE_HIT_RADIUS_SCALE`, reporting
`AimResult.bossHit` / `InputState.aimHitBoss`; the HUD reticle turns red
and the sightline highlights only on a PIP lock (`input.pipLocked`, see
PIP 1/PIP 2 below), at the predicted centre in the `pipKind` colour
(`0xff8800` for `boss`/`launched`), not on a raw hit on the boss sphere
or launched mine's current position. Rendered by `src/render/boss.ts` (orange wireframe
sphere with an inner core — orange normally, white while `boss.enraged` —
scaled by `bossCurrentScale`, plus a pool of 16 spiky red
icosahedron mines with six axis spikes, scaled by
`bossMineCurrentRadius / bossMineRadius`, tumbling from `state.time`; no
prev-pose interpolation). Boss explosions burst 90 particles with the
ship's speed/life ranges in `src/render/particles.ts`, and
`explosionParams('boss')` uses the ship's audio params.

## Gold Carriers & pickup pods
`spawnWave` marks a distinct set of activated mines as Gold
Carriers per `getWaveSpec`'s gold range — 0 on wave 1 and on
boss-only waves, exactly 1 on wave 2, 1–2 on other non-boss waves
(`isGoldCarrier`, radius `goldCarrierRadius` 1.9, +200 on a
laser kill). A laser kill — only, never a ship ram — drops a Pickup
Pod (`src/sim/pickups.ts`, pooled, 8 slots) at the mine's bobbed
center with the mine's drift velocity; the reward is rolled at spawn
via `state.rng`, so pod color is truthful before collection. Waves
< 6 (`pickupRepairMinWave`) always drop overcharge and consume no RNG
roll (short-circuit); waves ≥ 6 drop repair with 25%
(`pickupRepairChance`) chance, else overcharge. Pods drift, age out at
15 s (last 2.5 s blink), and within 13 u of the ship magnet-pull
toward it (accel 30, damping `exp(-3.5·dt)` while pulling) until
contact; once tethered, the pull persists even if the ship leaves
capture range, until expiry, collection, or dying. Collection grants the full effect; laser collection
(`checkLaserPodCollisions`, point-vs-sphere at `pickupRadius`) halves
only the score-bearing rewards (1000→500 repair at full hull,
250→125 overcharge). Repair at damaged hull restores +1 hull for 0
points; at full hull it pays double (`pickupRepairScore` × 2) and sets
`lastPickupFullHullBonus`, so the HUD shows `BONUS FOR EXTRA REPAIR
CELL` for the 1.5 s flash window, overriding the overcharge
countdown/bar. Overcharge stacks permanently for the run: only contact/tether
collection increments `SimState.overchargePickups`; laser collection
sets the timer to `overchargeDurationForCount` of the current count
without incrementing it (base 15 s at count 0). The grant is
`overchargeDurationForCount` = `min(60, 15 + 5 × count)` (1st tether
pickup = 20 s, 9th+ = 60 s), persisting across waves and
death/respawn; only `createSimState`/`resetSim` reset it. The HUD bar
uses the same helper as its denominator. Overcharge fires twin bolts at half
`fireInterval` (0.25 s base), offset ±0.9 along ship-right, each
aimed from its own spawn position at `input.aimTargetPoint` so both
converge on the reticle target (`src/sim/lasers.ts`). Player lasers
are capped in flight at `maxLasersInFlight` (5) normally and
`maxOverchargeLasersInFlight` (10) in overcharge (including
`#debug=dual`); a blocked shot consumes no cooldown, and a twin
volley spawns only as many bolts as fit under the cap. Pods persist
across wave clears and keep aging/drifting during the death hold
(no magnet/collection while dying). Rendered by
`src/render/pickups.ts` (wireframe octahedron + inner solid, tether
line while pulling); the DOM HUD (`src/render/hud.ts`) shows the
overcharge countdown with a draining bar and a 1.5 s pickup flash.
Audio: rising pickup chime and a distance-scaled tractor hum
(`src/audio/soundMath.ts`, `src/audio/sound.ts`).

## Rendering

Camera vertical FOV is compensated above 16:9 via
`src/render/cameraFraming.ts` to cap horizontal FOV; aspects ≤ 16:9
(portrait/narrow) keep 75°.

Off-screen target indicators (`src/render/offscreenIndicators.ts`,
pure projection in THREE-free `src/render/offscreen.ts`):
camera-relative (chase camera pose, not ship-forward) DOM arrows for
every active threat/pickup outside the frustum — mines (incl. gold
carriers and boss-launched supply mines), hunters, the boss, and
pickup pods; enemy bolts and orbiting/launched boss mines are
excluded. `projectOffscreen` takes the camera's `matrixWorld` basis
(right/up columns, forward as the negated column 2 since cameras
look down −Z, refreshed with `updateMatrixWorld()` after
`chaseCamera.update()`) and the live `camera.fov`/`aspect`; targets
behind the camera are flipped and the NDC direction is scaled
uniformly onto a ±0.92 edge ring so arrows slide along the edges
instead of bunching in the corners. One preallocated
`<div class="offscreen-marker">` per pool slot
(`minePoolSize + enemyPoolSize + 1 boss + pickupPoolSize` = 29),
positioned by `translate3d` + `translate(-50%, -50%) rotate(deg)`
with a `clip-path` glyph and `drop-shadow` glow; mines use their
bobbed centre, the boss is larger with a ring, and colours match the
renderers (mine `0xff2244`, gold `0xffcc00`, skirmisher `0xff8800`,
lancer `0xff00ff`, boss `0xff8800`, repair `0x00ff66`, overcharge
`0x00ffff`). Shown only during active play
(`input.locked && !state.dying && !state.gameOver`); visible
on-screen targets get no marker (3D models / PIP 2 / reticle cover
them), but an on-screen target occluded by the core gets a dimmed
diamond instead. Occlusion requires `depth > 0` and
`|ndcX| <= 1 && |ndcY| <= 1` (off-screen edge arrows take precedence;
a target consumes at most one pool slot) and a camera→centre segment
— camera, not ship nose, to the bobbed centre for mines — hitting the
exact `coreHalf` AABB with no radius growth. The diamond is
screen-aligned (no `rotate()`), dimmed via `.offscreen-marker.occluded`
(`opacity: 0.65`), placed at the target's true projected position
floating over the core face in the target's colour, with the boss
keeping its larger size/ring. The pure helpers `projectToNdc`
(unclamped NDC) and `segmentHitsCore` (slab test re-implemented in
`offscreen.ts`, same semantics as `hasLineOfSight` in
`src/sim/enemies.ts`: endpoint inside counts, grazing counts as
blocked) implement the test; `projectOffscreen` is unchanged.
Occluded markers share the same 29-slot pool, iteration order, and
active-play gating.

12 emissive face planes; outer faces have `LineSegments` grids (spacing 4 u,
each line split into segments between adjacent grid points), core faces
have no grid. Outer grids are cyan (`0x00ffff`); outer borders are
0.4 u quad frames in core orange (`0xff4400`, same as the center cube)
offset −0.05 toward the corridor — `LineBasicMaterial` linewidth is
ignored by WebGL, so lines would stay hairline and break at corners.
Outer wall planes stay
black. Outer grid brightness is per-vertex (`vertexColors`, material color
white, opacity 1, `depthWrite: false` so coincident edge lines at face
corners do not shimmer). Each segment gets `outerGridBaseIntensity + proximity ·
outerGridProximityIntensity` (0.01 + 0.04·proximity, dimmed so the
ripple stands out) plus a bounce ripple
`rippleIntensity(d, flashAge, rippleSpeed, rippleWidth, flashRadius,
rippleFadeRate)·0.7`
(d from `flashPoint` in face-local coordinates; a Gaussian ring front
expanding at 24 u/s with a fading interior trail and an age fade
envelope, reaching the 8 u rim in ~0.33 s and fading out after) —
plus, for the
single grid cell containing `laserFlashPoint`, `laserFlash·0.7` on that
cell's four edges only (segment-level test, so neighbours sharing a
corner vertex stay dark). No flash discs are used. Core faces are
opaque (black base, depth-writing, emissive proximity/flash glow unchanged)
so they occlude anything behind them; their border is offset +0.05 along
the outward normal to avoid z-fighting with the depth-writing plane. The 3D HUD (`src/render/coreHud.ts` +
THREE-free `src/render/vectorFont.ts`) draws `SCORE`/`WAVE` as
hand-authored stroke glyphs (`LineSegments`) on all 6 core faces — the
`SCORE`/`WAVE` titles at 60% glyph size (`TITLE_GLYPH_HEIGHT` /
`TITLE_GLYPH_ADVANCE`) with the number at full `GLYPH_HEIGHT` /
`GLYPH_ADVANCE` on a shared baseline (`buildLabelValueSegments`), so a
6-digit score spans 16.84 of the 20-wide face instead of overflowing
at 20.24 — and
the hull line as one miniature ship icon (`buildShipSegments`) per hull
point — icons disappear one by one as hull drops. One shared geometry
per line is reused by every face and rebuilt only when that line's
value changes; text/icons are offset +0.1 along the face normal. The DOM
HUD is pause/game-over overlays, the controls hint, and the gimbal
cursor reticle/nose dot (see Aiming below).
Pooled ship/laser/mine/enemy meshes (mines: spiky wireframe
icosahedra, slow tumble from `state.time`; hunters: spiky wireframe
spheres/discs in `src/render/enemies.ts`, interpolated between sim ticks
like lasers; boss: orange wireframe sphere plus spiky mine pool in
`src/render/boss.ts`, no interpolation). Chase camera 7 u back / 3.2 u up,
smooth-damped `1 - exp(-8·dt)`, with a velocity lead of `v/8` on the
desired position (cancelling the first-order follower's steady-state
lag, so a wall bounce that flips velocity does not swing the camera
past/below the ship) and a hard clamp of the camera position into the
outer box / out of the core (shrunk/grown by the ship radius), since
the offset can point outward when the ship is against a wall. On a ship
teleport (death respawn or `resetSim` restart) the camera `snap`s
directly to the follow pose instead of damping from the old location,
which would sweep through the core/walls. The camera rolls with the ship:
`camera.up` is set to the ship's local up before `lookAt` (Three's
`lookAt` reads `camera.up`, it takes no up parameter), so the camera's
right axis stays parallel to the ship's right axis and the wings remain
horizontal on screen at any roll. DOM HUD is pause/game-over
overlays, the controls hint, and the gimbal reticle/nose dot; score/wave are shown as 3D text and
hull as ship icons on the inner core walls (see above).
The spawn shield (`src/render/shield.ts`, `createShieldRenderer`)
is a two-layer wireframe ellipsoid around the ship: a
`SphereGeometry` of `config.spawnShieldRadius` (2.2) with 16×12
segments, flattened along ship-local Y by
`geometry.scale(1, config.spawnShieldYScale, 1)` (0.6) baked in
before deriving a `WireframeGeometry`, rendered as `LineSegments`
with a cyan-white (`0x88ffff`) `LineBasicMaterial`, over a faint
`Mesh` fill from the same geometry with a cyan-white
`MeshBasicMaterial` (`DoubleSide`). Both layers use
`AdditiveBlending`, `depthWrite: false`, `frustumCulled = false`,
and `renderOrder` 9 (below the sightline's 10), and are synced
next to `shipRenderer.sync` in `main.ts` from the ship's render
position and `renderQuat` (position, quaternion, and uniform
scale applied to both layers). Line opacity idles 0.35–0.60 and
fill opacity 0.03–0.06 via `sin(state.time * 6)` — the shimmer
advances only through `stepSim`, so it freezes on pause — with a
`1 + 0.03 * sin` scale pulse, flashing to up to 0.95 line / 0.30
fill opacity and `1 + 0.12 * flashFactor` scale while
`shieldFlashTimer` runs (flash terms are 0 when
`shieldFlashTimer <= 0`). Both opacities are multiplied by the
fade factor toward expiry in the last `spawnShieldFadeDuration`
(0.5 s, minimum factor 0.35). Both layers are hidden when
`state.dying`, `state.gameOver`, or `spawnShieldTimer <= 0` — the
timer stays `0` (renderer hidden) until `stepSim` arms a pending
shield, so no shield shows before the first input or during the
fanfare; `sync` allocates nothing.
The start/game-over logo (`src/render/logo.ts`, pure layout/animation math
in THREE-free `src/render/logoMath.ts`) is a camera-parented group of
per-letter groups built as extruded 3D prisms from the same
hand-authored vector font used for the core-wall HUD (`glyphStrokes` in
`src/render/vectorFont.ts`, including T/M/N/I/D, which that file needed
added for "STARMINES 3D" — no font asset, `FontLoader`, or
`TextGeometry`), `scene.add(camera)` once so camera children render.
Each glyph stroke is thickened into a ribbon polygon (offset along
averaged segment normals, miter distance clamped so sharp turns bevel
instead of spiking) and extruded `0.6` with `bevelEnabled: false` into
a solid opaque dark fill (`0x05030a`, `depthWrite: true`,
`polygonOffset` factor/units 1, unlit `MeshBasicMaterial` — the scene
has no lights), so front faces cleanly occlude back wireframe edges
and internal faces where extruded strokes overlap. `EdgesGeometry`
segments are split by z into bright front-face edges (`0x55ffff` for
every letter) and darker depth/back edges (`0x0088aa` for every
letter), so the whole title is one all-cyan neon row. Ribbon corners on the glyph baseline/cap are clamped to the
exact edge so mitered diagonal turns (e.g. N's bottom-right vertex) do
not dip below the shared baseline, and the advance between N and E gets
an extra `0.3` glyph units so their extruded edges keep a clear gap. Edge materials are shared per colour so their opacities
are written only a few times per frame. A slowly tumbling spiked
icosahedron StarMine wireframe emblem (mirroring `src/render/mines.ts`,
tinted warm gold `0xffaa22` for hull, edges, and spikes) is parented to
the `D` entry and centred in the D's hollow counter at mid-depth, sized
to ~45% of the counter's inner height with a thin gap on every side.
The `3D` letters are tilted ~10° around Y only — a Y rotation preserves
y, so they use the exact same shared `flyY` baseline and `meshScale`
cap height as STARMINES (no forward Z offset, which would lift and
enlarge them through perspective), and the layout's advance spacing
keeps `3` and `D` from overlapping. Each letter gets its own group at the uniform
`GLYPH_ADVANCE` spacing (scaled by the letter height), and the row is
shown before the first pointer/touch lock and again on each transition
into `state.gameOver` (never during `dying`, where the DOM pause overlay
remains; on mid-game Esc pause it is shown statically — see the pause
sentence below). All letters share one easeOutCubic progress (no stagger): the row's
landing centre stays screen-fixed, but letter offsets from the centre
are uncompressed, so the row's width/spacing and glyph size magnify
2.4x at the start depth (5 u) and shrink to final size at the 12 u
plane; the apparent baseline position rises via `letterFlyY` from below
the viewport; local mesh scale stays constant, so the
shrink comes from depth alone. They settle into a static row sharing one
font baseline (geometry y = 0 left untranslated), staying on the same
horizontal line throughout the flight. The landed row is centred in the empty band above the `SCORE`
line on the +Z core face: each frame the world anchor `(0, 7.25, 10)`
— midway between the top of the SCORE glyphs (3.4 + 2.2/2) and the top
edge of the 20 u face — plus the face's left/right edges are projected
onto the logo plane, the row centres on the projected anchor (half the
cap height above the baseline) and spans 80% of the projected face
width, leaving equal margins at both sides; when the +Z face is not in
front of the camera or the anchor projects off-screen it falls back to
the screen-centred layout. Layout is recomputed each frame from
`camera.aspect`/`fov` — letter height capped at 20% of viewport
height, letters spread evenly to span the target width when the natural
string is narrower, and the whole string scaled down uniformly when
wider. When the animated fly-in first reaches progress 1, the landing
settles: a render-only pulse (`settlePulse` in `logoMath.ts`, decaying
over `LOGO_SETTLE_DURATION`) spikes the wireframe-edge opacity, brightens the
+Z core face via `arenaRenderer.sync(state, pulse)` (`landingPulse`
adds to that face's intensity only), and `logo.takeLanding()` makes
`main.ts` play `sound.playLogoThump()` once (it creates/resumes the
AudioContext if needed — the first landing precedes any user gesture,
so a thump scheduled on the suspended context plays when the first
gesture resumes it); the pulse is render-only
and never touches sim state. The prompt line below the word is DOM
(`#logo-prompt` via `hud.ts`'s `computeLogoVisible`). On mid-game pause
(started, unlocked, not game over/dying) the logo is also shown, but
statically at its landed pose with no fly-in and no settle — `computeLogoPaused` in hud.ts, `logo.sync(visible, dt, animate=false)` forcing progress to 1, bypassing core-face anchoring and screen-centred at `LOGO_PAUSE_WIDTH_FRACTION` (0.75) of the viewport width, so its position/size do not vary with camera distance to the core — while `#pause-overlay` remains visible as the resume prompt (it has no dimming background, so the 3D logo behind it stays undimmed, and its resume text is positioned just below the landed logo each frame via the fraction returned by `logo.sync` (`logoTextTopFraction` in `logoMath.ts`) applied in `hud.sync`); start/game-over keep the animated fly-in.
Aiming converges in 3D (`updateAim` in `src/main.ts`): the virtual
cursor is converted to NDC via `reticleToNdc` (`src/render/hud.ts`,
the same 35%-of-min-dimension travel the DOM reticle uses — not
full NDC) and unprojected from the chase camera (after
`camera.updateMatrixWorld()`, since `chaseCamera.update` does not
refresh `matrixWorldInverse`) into a ray, intersected
against active mines and the arena walls (clamped to 108 u, the max
laser range), and `InputState.aimDir` is set from the ship nose toward
that hit point, clamped to a 35° cone of ship forward. Lasers fire
along `aimDir` (`src/sim/lasers.ts`), so the HUD reticle, the 3D
sightline, and fired bolts all converge on the same spot.

**PIP 1 / PIP 2 (predictive lead indicator).** PIP 1 is the existing
camera-ray reticle pip above. PIP 2 is a single secondary marker
(`src/render/pip.ts`) at a shootable mover's predicted intercept
position, shown always-on independently of the L sightline toggle,
gated only by `input.locked && !state.dying && !state.gameOver &&
input.pipActive`. Selection runs in `updateAim` (`src/main.ts`) over
shootable movers only — active mines, active hunters, the boss
sphere, launched boss mines (`state === 'launched'`), and active
enemy bolts; orbiting boss mines, pickup pods, and inactive entities
are excluded. Each candidate is predicted with first-order
`computeLeadTarget` from the ship nose (`position + forward * 2.0`)
at `config.laserSpeed` (90 u/s), with no bob-phase advance,
growth-to-arrival, or quadratic refinement. A candidate is rejected
if its predicted centre is beyond `MAX_LASER_RANGE` (108), outside
the outer box, or fails `hasLineOfSight(nose, predictedCentre,
config.arena.coreHalf)`; among the survivors, the angularly closest
whose predicted centre lies within `PIP_CONE_ANGLE` (10°) of the
camera ray through the reticle is kept, tie-broken by nearer to the
nose. The result is written to the `pip*` fields of `InputState`
(`pipActive`, `pipLocked`, `pipKind`, `pipIndex` — pool index, `-1`
for the boss sphere — `pipPosition` predicted centre, `pipRadius`,
and `pipCurrentPosition`, the target's current effective centre,
bobbed for mines). `pipKind` is `'mine' | 'skirmisher' | 'lancer' |
'boss' | 'launched' | 'bolt'` — hunters are split directly by
`enemy.kind`, so renderers colour by `pipKind` alone and never index
`state.enemies[pipIndex]`. Lock requires both the reticle ray
(`rayPredictedSphere`, `src/render/aim.ts`) to hit the predicted
sphere and the unclamped nose→`pipPosition` angle to be
`<= AIM_CONE_MAX_ANGLE` (35°); a hit on a target's current position
no longer locks. On lock, `aimTargetPoint` becomes `pipPosition`
itself (the predicted centre, not the sphere entry point) and
`aimDir` is the nose→centre direction clamped to 35°, so locked
shots aim dead-centre. The raw `raycastAim` still populates
`aimHitMine`/`aimHitEnemy`/`aimHitBoss` (and their indices), but
those no longer drive any lock feedback: the reticle, sightline
highlight, and lock chirp are keyed on `pipLocked` only. PIP 2
renders a small fixed-size hollow cone (0.35 u radius, open-ended
wireframe, tip oriented along the target's velocity — the lead
vector `pipPosition - pipCurrentPosition` — deliberately not scaled
to `pipRadius`, which duplicated the target's silhouette) at the
predicted centre plus a dashed line from the current centre
(`pipCurrentPosition`) to the
predicted centre, dim (opacity 0.35) unlocked and bright (0.9)
locked, always cyan (`0x00ffff`) unlocked and red (`0xff2244`)
locked, regardless of `pipKind`. Accepted
first-order limitation: steering hunters and the curving boss orbit
are best-effort constant-velocity predictions.

The DOM HUD
(`src/render/hud.ts`) shows a fixed center-screen nose dot plus a neon
circular reticle at the cursor offset (up to 35% of the smaller
viewport dimension), turning red on a PIP lock (`input.pipLocked`).
The 3D sightline
(`src/render/sightline.ts`) draws the laser line from the nose
(interpolated render pose — the same pose as the ship mesh and
camera, so it stays attached to the rendered nose between sim ticks)
to `aimTargetPoint` when pointer-locked; it is hidden by default and
toggled for debugging with key L (`InputState.showSightline`, not
listed in on-screen controls). On a PIP lock only
(`input.pipLocked && input.pipActive`) it brightens in the `pipKind`
colour and a small fixed-size sphere (0.35 u, matching PIP 2) at
`pipPosition` highlights the predicted centre; otherwise the line is
plain cyan with no highlight. Laser bolts are likewise interpolated between the previous
and current sim tick (`src/render/lasers.ts`, previous positions
snapshotted in `main.ts` before each step): holding them at the latest
tick would freeze them for several render frames at high refresh
rates (4 frames at 240 Hz) and then jump them by a full tick of
travel, strobing into apparent parallel copies while strafing.
Collisions record one-shot explosion events (`state.explosions`, pool of
8) consumed by `src/render/particles.ts`: a pooled additive burst of
  camera-facing spinning triangles (28 particles for a mine, 48 for a
  hunter, 90 for a ship hit at the pre-respawn position or a boss kill), cooling from white through yellow and
orange to red as they shrink with life, damped by drag. Each event
carries the exploding object's velocity at the hit (mine drift, or ship
velocity before it is zeroed), which is added to every particle's
initial burst velocity. A ship hit enters a
death sequence (`state.dying`, `deathDelay` = 1.5 s, matching the ship
burst's max life): the ship is held at the impact point with velocity
zeroed and hidden, the chase camera stays focused on the explosion,
and `stepSim` respawns only when the timer expires (hull 0 then sets
`gameOver`). The respawn recomputes face `proximity` from the spawn
point: the dying/game-over paths otherwise skip the normal path's
`computeProximity`, which would leave the death point's glow frozen on
the core face (blown out if the ship died against it). The render pose
likewise snaps to the spawn pose on respawn rather than interpolating
the prev-pose → spawn line, which could pass through the core and
render the ship inside/behind a core face.
`Enter` or clicking the canvas in `main.ts` calls `resetSim` when
`gameOver` (resetting the aim cursor and firing first) and requests
pointer lock. A `dying` → respawn transition likewise resets the aim
cursor and firing.

## Sound
`src/audio/sound.ts` (`createSoundEngine`) synthesizes everything from
oscillators and one shared 2 s white-noise buffer — no assets, no
dependencies. The `AudioContext` is created lazily on a user gesture
(click / pointer lock, `ensure()`); without WebAudio the engine is a
no-op. `M` toggles mute via the master gain.
- Thrust roar (continuous, `sync()`): looped noise through a lowpass
  filter with an 11 Hz cutoff LFO. Gain/cutoff follow
  `thrustLevel()` — primary thrust (W/S) is full, each secondary axis
  (strafe/vertical) adds 0.65, capped at 1 — plus a gentle ship-speed
  term; silent while unlocked, dying, or game over.
- Lasers (`step()`, `flags.laserFired`): square wave dropping
  920 → 180 Hz over 0.14 s, panned from the nose (2 u ahead of the
  ship, so centered and full gain at the listener).
- Laser lock chirps (`sync()`, `input.locked && input.pipLocked`):
  dual-tone sine chirp (880 → 1318.5 Hz) on lock acquisition,
  repeated every 0.4 s while held. Keyed on PIP lock for every
  `pipKind` (mines, hunters, boss, launched mines, and bolts), not
  on `input.aimHitMine` or mines only.
- Wall-bounce thumps (`step()`, `flags.wallBounceSpeed`): FM sine
  carrier/modulator (ratio 3.01); pitch, modulation depth, gain, and
  duration scale with the ship's largest pre-reflection velocity
  component reported by `collideArenaSphere`'s optional `BounceReport`
  out-param (mine bounces report nothing). Silent below 1 u/s.
- Explosions (`step()`, new `state.explosions` id per slot — the
  particle renderer still owns consuming the events; ids are
  monotonic via `SimState.nextExplosionId`, so an overwritten pool
  slot still triggers audio): filtered
  noise burst plus a sub-bass sine drop; ship hits are longer (1.9 s
  vs 0.85 s), lower, and louder than mine hits. Panned to the
  event's position, so distant mine kills are quiet and off-axis.
- Proximity siren (continuous, `sync()`): sine with a vibrato LFO
  when the nearest active mine's bobbed center is within 16 u
  (`SIREN_RANGE`), panned toward that mine. Gain is constant
  (`SIREN_MAX_GAIN`); the panner's inverse falloff (refDistance 8 u
  = `SIREN_FULL_DISTANCE`) halves it by 16 u. Base frequency
  (520 → 1000 Hz) and vibrato rate/depth ramp inside 8 u as the
  mine closes in.
- Wave-clear fanfare (`step()`, `shouldPlayFanfare` — `waveCleared`
  and wave > 1, so the initial wave-1 spawn is silent): triangle
  arpeggio C5 → E5 → G5 → C6 (plus C7 from wave 3) with a final
  chord of the last three tones, staggered faster on higher waves
  and lasting exactly `config.fanfareDuration` (2.0 s). The sim
  holds the new mines' growth for the same duration via
  `SimState.spawnHoldTimer`, decremented in `updateMines` (both
  normal and `dying` branches); `resetSim` and the initial spawn
  leave the hold at 0. While the hold runs, `stepSim` also
  auto-steers the ship back to `config.spawnPosition` /
  `spawnOrientation` (`autoSteerShip` in `src/sim/ship.ts`:
  exponential approach at `autoSteerRate`, capped at
  `autoSteerMaxSpeed`, orientation via `quatSlerp`, detouring
  around the inner core) instead of integrating player input, and
  suppresses new laser spawns via `updateLasers`' `suppressFire`
  flag.
- Hunter alarm (continuous, `sync()`, pointer-locked only): sine with
  a vibrato LFO when the nearest active hunter is within 16 u
  (`hunterAlarmParams`, same range/full-distance ramp as the siren but
  lower: 380 → 700 Hz, gain 0.12), panned toward that hunter. Enemy
  bolts play a short pitch-dropping sawtooth (`enemyBoltParams`) from
  `flags.enemyBoltFired`, panned from the firing hunter.
- Mine-growing voice (continuous, `sync()`): triangle oscillator
  whose frequency (180 → 520 Hz) and gain (0 → 0.12) follow the
  most-grown active mine's `spawnAge / mineGrowDuration`
  (`mostGrownMineCenter`), panned toward that mine; silent while
  unlocked, during the fanfare hold, or when no mine is growing.
- Directional audio: the WebAudio listener sits at the ship
  (`computeListenerPose` — ship position, forward = local −Z, up =
  local +Y), not the chase camera, so ship-attached sources stay
  centered and mine distances keep their sim meaning. Mine and
  explosion sources route through HRTF `PannerNode`s with inverse
  distance falloff (`PANNER_REF_DISTANCE` 8 u, rolloff 1,
  maxDistance 1000 — far beyond the arena diagonal, so falloff
  never hard-cuts); the laser uses an equalpower panner. Thrust,
  wall-bounce, fanfare, and lock chirps stay non-positional
  (ship-local feedback / UI cues). One-shot effects disconnect
  their nodes in the primary source's `onended` handler. No
  library: native `PannerNode` only.
All effect numbers are pure functions in `src/audio/soundMath.ts`
(`thrustLevel`, `laserParams`, `bounceParams`, `explosionParams`,
`sirenParams`, `nearestMineCenter`, `fanfareNotes`,
`mineGrowthProgress`, `growingParams`, `computeListenerPose`, …)
with colocated Vitest tests.

## Milestones
- M1: arena, 6DoF flight, proximity glow, wall bounces, lasers.
- M2: drifting/bobbing mines, laser/ship collisions, wave loop, hull,
  score, game over. Seeded mulberry32 RNG for deterministic tests.

## Testing
Vitest, colocated `src/sim/*.test.ts` plus pure-logic `src/render/*.test.ts`
(no WebGL/Three.js imports). No WebGL/Three.js tests.
Verify each milestone: `npm run typecheck`, `npm test`, `npm run build`.
