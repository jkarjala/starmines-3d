# Hunter 2-hit core explosion

## Goal

Hunters (both kinds) take 2 laser hits to kill. First hit explodes the inner
core sphere only — rim and spikes stay intact and the hunter keeps fighting.
Second hit kills as before.

## Current state (verified)

- `src/sim/enemies.ts:676-697` `checkLaserHunterCollisions`: one hit
  deactivates the hunter, records a `'hunter'` explosion, awards
  `enemy.score` (300 skirmisher / 400 lancer).
- `src/sim/enemies.ts:14-27` `Enemy` has no damage state; `createEnemies`
  (`:36-55`) and `spawnHunters` (`:238-266`) initialize/reset fields.
- Render `src/render/enemies.ts`:
  - Lancer `buildBallGroups` (`:101-130`): hull + wireframe sphere at
    `radius * 0.5` (the core), plus 8 cube-corner spike cones.
  - Skirmisher `buildDiscGroups` (`:132-177`): disc + edges, front dome +
    dome wireframe (the core sphere), plus 12 rim spikes.
  - `sync` (`:200-232`) toggles whole-group `visible` by `active`/`kind`
    and scales by `enemyCurrentRadius / kindRadius`. Core meshes are
    anonymous children today — no per-mesh handles.
- Explosion reuse: `recordExplosion` (`src/sim/mines.ts:244`) feeds the
  particle burst (`src/render/particles.ts:123`, `'hunter'`) and sound
  (`explosionParams('hunter')`). No new kind needed.
- Wave clear (`src/sim/game.ts:354-362`) blocks on any `enemy.active`;
  ship contact (`src/sim/enemies.ts:725-740`) deactivates + damages.
  Both stay unchanged because a damaged hunter stays `active`.

## Decisions (confirmed)

1. Both kinds. Lancer core = half-radius ball hull + wireframe.
   Skirmisher core = front dome + dome wireframe. Disc/edges and all
   spikes remain visible after the first hit.
2. First hit: consume the laser, set damaged state, record a `'hunter'`
   explosion (particles + sound), **no score**, hunter stays active.
   Second hit: deactivate, record explosion, award full score.
3. Damaged hunter is otherwise unchanged: same AI (orbit/charge/dash,
   bolt firing), same `enemyCurrentRadius` hitbox for lasers/ship/mines,
   ship contact still damages the ship and deactivates the hunter, still
   blocks wave clear. A hit while still growing counts as the first hit.
4. State is a boolean `coreDestroyed` on `Enemy`; no `SimConfig` change.

## Tasks

### 1. Sim state — `src/sim/enemies.ts`

- Add `coreDestroyed: boolean` to `Enemy` (`:14-27`).
- Initialize `false` in `createEnemies` (`:36-55`).
- Reset `false` in `spawnHunters` for each activated slot (`:238-266`,
  alongside `enemy.score` / `enemy.timer` resets). This is the only
  spawn path (`resetSim` / wave advance / `debugAdvanceWave` all call
  `spawnHunters`), so pool-slot reuse is covered.

### 2. Two-hit laser collision — `src/sim/enemies.ts:676-697`

Rewrite the hit branch, preserving the `enemyCurrentRadius` hit test,
loop order, and `break` (laser spent) semantics:

- On hit, always consume the laser (`active = false`, `life = 0`).
- If `!enemy.coreDestroyed`: set `coreDestroyed = true`, call
  `recordExplosion(state, 'hunter', enemy.position..., enemy.velocity)`,
  `break`. No score, enemy stays `active`.
- Else: `enemy.active = false`, `recordExplosion(...)`,
  `state.score += enemy.score`, `break`.

Consequence (intended): a second laser in the same `stepSim` (dual
laser) can land the killing blow immediately after the first.

### 3. Render — `src/render/enemies.ts`

- Change `buildBallGroups` / `buildDiscGroups` to retain core-mesh
  handles per pool slot, e.g. return `{ group, coreMeshes: THREE.Object3D[] }[]`
  (or parallel arrays). Core meshes: lancer hull + wireframe; skirmisher
  dome + dome wireframe. Spikes/disc/edges are not core meshes.
- In `sync`, for the active enemy's group, set each core mesh
  `visible = !enemy.coreDestroyed`. Inactive groups are already hidden
  by the group-level toggle. No per-frame allocation: handles are
  preallocated at build time; only `visible` flags change.
- Keep position/quaternion interpolation and growth scaling untouched.

### 4. Tests — `src/sim/enemies.test.ts`

- Update `placeEnemy` helper (`:32-46`) to set `coreDestroyed: false`.
- Rewrite the existing one-hit test (`:335-346`) into two-hit coverage:
  first hit → laser consumed, enemy still `active`, `coreDestroyed`
  true, score 0, `'hunter'` explosion recorded; second hit (fresh
  laser) → enemy inactive, score = kind score, explosion recorded again.
- Add a lancer variant (same sequence, `lancerScore`).
- Add: first hit while growing (`spawnAge = 0`) sets `coreDestroyed`
  and leaves the enemy active.
- Add: damaged hunter still damages/deactivates on ship contact
  (regression for decision 3).
- Add: `spawnHunters` resets `coreDestroyed` (damage a hunter, respawn
  the wave, assert `false`).
- No WebGL/render tests (per `AGENTS.md`); render change is verified by
  typecheck/build + manual play.

### 5. Docs

- `ARCHITECTURE.md`: update the hunter section — 2 laser hits, first
  hit destroys the core sphere (rim/spikes remain, hunter keeps
  fighting), second hit kills and scores.
- `README.md`: only if it documents hunter hit behavior; otherwise skip.

## Validation

- `npm run typecheck`
- `npm test`
- `npm run build`
- Manual: `#debug=4` (lancer) and `#debug=8` (skirmisher) — first laser
  produces a burst and leaves only rim/spikes; hunter keeps attacking;
  second laser kills and awards score. Confirm a damaged hunter still
  blocks wave clear.

## Out of scope

Configurable hit count, split/half scoring, disabling AI or shrinking
the hitbox after core loss, new explosion kind/sound, ship-contact
changes, hunter-vs-mine / bolt-vs-mine changes.
