# Spawn Shield (2s Spawn God Mode) — Implementation Plan

## Context

Hunters can kill the player from behind immediately after a wave advance (reported on wave 11: skirmisher T2 + lancer T2). Hunters spawn ≥15 u from the spawn point with blocked line-of-sight (`src/sim/enemies.ts:139` `spawnHunters`) and a 2.5 s grace (`hunterSpawnGrace`), but during the 2.0 s fanfare hold (`spawnHoldTimer`, decremented in `updateMines`) both hunter movement and the grace timer are frozen — the shield must not burn down during the hold either. There is currently no ship-spawn protection; the only invulnerability is the debug `#debug=god` flag threaded through `damageShip`.

## Decisions (resolved with user)

- **Trigger — every spawn.** Arm on `respawnShip` (initial `resetSim` and death-`deathTimer` expiry) and on `spawnHunters` (wave advance in `stepSim` and `debugAdvanceWave`). This covers the wave-11 case and the death-respawn case where hunters are *not* frozen.
- **Duration — 2 s of real protection, frozen during the hold.** `spawnShieldTimer` does not decrement while `spawnHoldTimer > 0` (mirrors `updateEnemies`/`updateMines`). Decrement *after* the collision checks in `stepSim`, so exactly 120 ticks at 60 Hz are protected (decrementing before collisions, like `overchargeTimer` at `game.ts:345-347`, would give only 119).
- **Hit resolution — consume attacker, no ship explosion, flash the shield.** Attacker is deactivated as today (mine/hunter/bolt/launched mine spent), but `damageShip` records no `'ship'` explosion and does no hull/velocity/`dying` change; instead it sets `shieldFlashTimer`. Debug god behaviour is unchanged.
- **Visual — 2.2 u additive shimmer + fade-out.** New `src/render/shield.ts`; `MeshBasicMaterial` cyan-white `0x88ffff`, `AdditiveBlending`, `depthWrite: false`, `DoubleSide`, opacity shimmering 0.12–0.28 via `sin(state.time * 6)`, scale pulse, fade toward expiry in the last 0.5 s (min factor 0.35), absorbed hit flashes opacity to ~0.85 / scale 1.12 for 0.25 s.
- **Storage — `ShipState`.** `spawnShieldTimer` + `shieldFlashTimer` on the ship (not `SimState`): `respawnShip` is the choke point and `spawnHunters` already receives `state`. Render reads `state.ship.*`.
- **Out of scope:** the bonus-pickup grant itself. Extension point only: a future pickup sets `state.ship.spawnShieldTimer = Math.max(state.ship.spawnShieldTimer, config.spawnShieldDuration)` — no new state, no stacking like overcharge. Do not add a `PickupReward` variant now.

## Batches

### Batch 1 — Sim state + config (3 files) — FIRST, everything depends on this
- `src/sim/config.ts` — add to `SimConfig` after `hunterSpawnGrace` (~line 83) and to `DEFAULT_CONFIG` after line 173: `spawnShieldDuration: 2`, `spawnShieldRadius: 2.2`, `spawnShieldFlashDuration: 0.25`, `spawnShieldFadeDuration: 0.5`.
- `src/sim/ship.ts:9-15` — add `spawnShieldTimer: number` and `shieldFlashTimer: number` to `ShipState`. `src/sim/ship.ts:317-327` — in `respawnShip`, set `ship.spawnShieldTimer = config.spawnShieldDuration; ship.shieldFlashTimer = 0;`.
- `src/sim/game.ts:126-132` — initialise both fields to `0` in `createSimState`'s ship literal. (Only this hunk in Batch 1; `stepSim` wiring is Batch 3.)

### Batch 2 — Damage path + wave-spawn arming (3 files) — DEPENDS on Batch 1
- `src/sim/mines.ts:324-334` — `damageShip(state, config, god = false, shielded = false)`: if `shielded`, set `state.ship.shieldFlashTimer = config.spawnShieldFlashDuration` and return *before* `recordExplosion`. Shielded takes precedence over `god`. `src/sim/mines.ts:343-360` — `checkShipMineCollisions(..., god = false, shielded = false)`, forward to `damageShip`; keep deactivating the mine and setting `flags.shipHitMine` first.
- `src/sim/enemies.ts:739-774` — add `shielded = false` to `checkShipHunterCollisions` and `checkEnemyBoltShipCollisions`, forward to `damageShip`. `src/sim/enemies.ts:257-263` — at the end of `spawnHunters`, set `state.ship.spawnShieldTimer = config.spawnShieldDuration` (covers `resetSim`, wave advance, `debugAdvanceWave`).
- `src/sim/boss.ts:794-808` — add `shielded = false` to `checkLaunchedMineShipCollisions`, forward to `damageShip`.

### Batch 3 — `stepSim` wiring (1 file) — DEPENDS on Batch 2
- `src/sim/game.ts:345-364` — compute once before the collision block: `const god = debug?.god ?? false; const shieldActive = state.ship.spawnShieldTimer > 0;` Pass `(state, config, god, shieldActive)` to all four checks (lines 358, 361–363). Immediately after `checkEnemyBoltShipCollisions`, decrement: `if (state.ship.shieldFlashTimer > 0) state.ship.shieldFlashTimer = Math.max(0, state.ship.shieldFlashTimer - dt);` and `if (state.ship.spawnShieldTimer > 0 && state.spawnHoldTimer <= 0) state.ship.spawnShieldTimer = Math.max(0, state.ship.spawnShieldTimer - dt);`. The `spawnHoldTimer` value here is post-`updateMines` (line 349), so it aligns with the `updateEnemies` freeze check — when the hold hits 0 that step, hunters move and the shield ticks. Do not touch the `dying` branch (shield is re-armed by `respawnShip` at line 310).

### Batch 4 — Render shield (2 files) — DEPENDS on Batch 1 only; INDEPENDENT of Batches 2–3 (can run in parallel with them)
- New `src/render/shield.ts` — `createShieldRenderer(scene, config)` returning `{ sync(position: THREE.Vector3, state: SimState): void }`. One `SphereGeometry(config.spawnShieldRadius, 24, 18)`, material as decided above, `frustumCulled = false`, `renderOrder = 9` (below sightline's 10). `sync`: hide when `state.dying || state.gameOver || state.ship.spawnShieldTimer <= 0`; else set `mesh.position` from `position`, opacity = `max(baseShimmer * fadeOutFactor, flashOpacity)` where `flashOpacity = 0.25 + 0.6 * (shieldFlashTimer / config.spawnShieldFlashDuration)` when flash > 0, and `mesh.scale` = pulse × `(1 + 0.12 * flashFactor)`. No allocations in `sync`.
- `src/main.ts:19-20` — import `createShieldRenderer`; `:50-59` — create it after `shipRenderer`; `:614` — call `shield.sync(renderPos, state)` next to `shipRenderer.sync`.

### Batch 5a — Sim unit tests (3 files) — DEPENDS on Batches 1–2
- `src/sim/ship.test.ts` (~line 301, `respawnShip` describe) — dirty both timers first, then expect `spawnShieldTimer === DEFAULT_CONFIG.spawnShieldDuration` and `shieldFlashTimer === 0` after `respawnShip`.
- `src/sim/mines.test.ts` (~line 376) — `checkShipMineCollisions(..., false, true)`: mine inactive, `hull` unchanged, `dying` false, velocity preserved, zero active explosions, `shieldFlashTimer === 0.25`. Existing god test unchanged.
- `src/sim/enemies.test.ts` (~line 532) — same assertions for `checkShipHunterCollisions` and `checkEnemyBoltShipCollisions` with `shielded = true`; plus `spawnHunters` arms `state.ship.spawnShieldTimer === 2`.

### Batch 5b — Integration tests (2 files) — DEPENDS on Batches 1–3; INDEPENDENT of 5a
- `src/sim/boss.test.ts` (~line 405) — `checkLaunchedMineShipCollisions(..., false, true)`: launched mine inactive, `hull` unchanged, `dying` false, no explosion, flash set.
- `src/sim/game.test.ts` — (a) `resetSim` arms the shield; a mine at the spawn point via `stepSim` is consumed with no hull loss, no explosion, flash set. (b) Freeze: `resetSim(state, DEFAULT_CONFIG, 10)` then `debugAdvanceWave` (wave 11) — after 60 `stepSim` calls `spawnShieldTimer` is still `2`; after 121 calls it is `< 2` and `> 1.9`. (c) Expiry: guard-loop `stepSim` until `spawnShieldTimer <= 0`, then a mine at the ship costs hull and enters the death sequence. (d) Death respawn re-arms: kill via direct `checkShipMineCollisions(state, DEFAULT_CONFIG)` (shielded defaults to false), run out `deathTimer`, expect `spawnShieldTimer === 2`. (e) **Existing tests must be updated:** `game.test.ts:272` and `:287` use `resetSim` + `stepSim` expecting immediate death — set `state.ship.spawnShieldTimer = 0` before placing the mine (they test death, not the shield).

### Batch 6 — Docs (2 files) — DEPENDS on Batches 1–5
- `ARCHITECTURE.md` — document `spawnShieldTimer`/`shieldFlashTimer`, arming sites, hold-freeze decrement, `damageShip` `shielded` semantics, and `src/render/shield.ts`.
- `README.md` — note the 2-second spawn shield.

## Risks / edge cases

- Direct-call collision tests bypass `stepSim`'s `shieldActive` computation (`shielded` defaults to `false`) — existing tests stay green; shield coverage comes from the new `shielded = true` direct tests plus Batch 5b integration tests.
- `shielded` precedence over debug `god`: a debug-god + shielded hit flashes instead of recording a ship explosion. Acceptable; debug god alone still records the explosion.
- Wave 0→1 advance from a fresh `createSimState` also arms the shield via `spawnHunters` — harmless (no hunters on wave 1).
- `gameOver` respawn arms the shield, but the `gameOver` early return (`game.ts:325`) and render hiding keep it inert.
- Shield blocks only the four `damageShip` paths; wall/core bounce is non-lethal and unaffected. Pickups and laser fire are unaffected.

## Validation

- `npm run typecheck`, `npm test`, `npm run build`.
- Manual: start with `#debug=11`, advance a wave — hunters frozen during the fanfare, shield visible shimmering; a hunter/bolt contact during the 2 s after the hold flashes the sphere with no hull loss; contact after expiry costs hull as before. `#debug=god` behaviour unchanged.
