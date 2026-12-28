# Gold Carriers & Tractor-Beam Pickups — Implementation Plan

## Goal

Starting on Wave 2, 1–2 mines per wave spawn as Gold Carriers. Laser-killing one releases a Pickup Pod that drifts with the carrier's momentum, can be magnet-pulled to the ship (or laser-collected from range), and grants either a Hull Repair Cell or an 8 s Rapid Twin-Laser Overcharge. Also double the default `fireInterval` from `0.125` to `0.25`.

## Confirmed decisions

- Reward type (repair vs overcharge) is rolled **at pod spawn** via `state.rng`, so pod color is truthful before collection. Laser collection grants the **full effect** (repair `+1` hull, overcharge 8 s); only score-bearing rewards are halved (full-hull repair `500 → 250`, overcharge `250 → 125`). Damaged-hull repair awards no points either way.
- **Laser kills only** drop pods. Ship ramming a Gold Carrier behaves exactly like ramming a normal mine (hull −1, death sequence, no score, no pod).
- Overcharge status goes in a **DOM HUD indicator** (`#hud`), not the 3D core HUD. The core HUD's 3 lines are unchanged; hull repair automatically re-renders the ship icons via the existing hull-change rebuild in `src/render/coreHud.ts:99-102`.
- Tuning bundle (all in `DEFAULT_CONFIG`): `magnetPullAccel 30`, damping `exp(-3.5·dt)` **only while pulling**, `podRadius 1.0`, dual bolts offset `±0.9` along ship-right, angle `±0.07 rad` about ship-up (diverging), re-collecting Overcharge refreshes to a full 8 s, pods persist across wave clears and keep aging/drifting during the death hold (no magnet/collection while dying), pod pool 8 (first inactive slot, overwrite oldest when full), gold count on waves ≥ 2 is `1 + (rng < 0.5 ? 1 : 0)` on distinct random slots chosen **after** placement.

## 1. Config — `src/sim/config.ts`

- Change `fireInterval: 0.125` → `0.25`.
- Add to `SimConfig` + `DEFAULT_CONFIG`:
  - `goldCarrierRadius: 1.9`, `goldCarrierScore: 200`, `goldCarrierMinWave: 2`
  - `pickupPoolSize: 8`, `pickupRadius: 1.0`, `pickupLifetime: 10`, `pickupBlinkDuration: 2.5`
  - `pickupMagnetRange: 13`, `pickupMagnetAccel: 30`, `pickupMagnetDamping: 3.5`
  - `pickupRepairChance: 0.2`, `pickupRepairScore: 500`, `pickupOverchargeScore: 250`
  - `overchargeDuration: 8`, `overchargeBoltOffset: 0.9`, `overchargeBoltAngle: 0.07` (radians)
- Update the stale comment in `src/sim/input.ts:20` (`TAP_FIRE_PULSE_MS`): the 50 ms pulse is still below the new 0.25 s interval.

## 2. Sim — new `src/sim/pickups.ts` (pure TS, zero Three.js imports)

Mirror `src/sim/mines.ts` patterns (type-only import of `SimState` from `game.ts`, preallocated pool, no allocations in hot paths).

- `export type PickupReward = 'repair' | 'overcharge'`
- `export interface Pickup { active: boolean; position: Vec3; velocity: Vec3; age: number; reward: PickupReward; pulling: boolean }`
- `export const PICKUP_HIT_RADIUS_SCALE = 1.25` (laser hit radius `1.25 u` > laser step `1.5 u/tick` diameter `2.5 u`, so no tunneling — same rationale as `MINE_HIT_RADIUS_SCALE`).
- `createPickups(poolSize): Pickup[]` — inactive, zeroed.
- `spawnPickup(state, position, velocity, reward)` — first inactive slot, else overwrite the oldest active pod (largest `age`); copies position/velocity, `age = 0`, `pulling = false`. Returns the slot or `null` if the pool is empty.
- `updatePickups(state, dt, config)` — per active pod, in order:
  1. `age += dt`; if `age >= pickupLifetime`, deactivate (expire, no reward).
  2. If `!state.dying` and `distSq(ship, pod) <= pickupMagnetRange²`: `pulling = true`; accelerate toward ship by `pickupMagnetAccel·dt`; then damp `velocity *= exp(-pickupMagnetDamping·dt)` (pulling only). Else `pulling = false`.
  3. Integrate `position += velocity·dt`; `collideArenaSphere(position, velocity, pickupRadius, arena, faces)` (pod bounces off outer/core walls, recording wall flash like mines).
  4. If `!state.dying` and `distSq <= (shipRadius + pickupRadius)²`: `collectPickup(state, config, pod, false)`.
  - While `state.dying`: steps 1, 3 only (age, drift, bounce; no magnet, no collection).
- `collectPickup(state, config, pod, viaLaser)` — deactivate; set `flags.pickupCollected = pod.reward`, `flags.pickupViaLaser = viaLaser`, `state.lastPickupReward = pod.reward`, `state.lastPickupTime = state.time`. Apply reward:
  - `repair`: if `hull < startHull` → `hull += 1`; else `score += viaLaser ? floor(pickupRepairScore / 2) : pickupRepairScore`.
  - `overcharge`: `overchargeTimer = overchargeDuration` (refresh, not stack); `score += viaLaser ? floor(pickupOverchargeScore / 2) : pickupOverchargeScore`.
- `checkLaserPodCollisions(state, config)` — point-vs-sphere (`pickupRadius · PICKUP_HIT_RADIUS_SCALE`) over active lasers × active pods; on hit deactivate the laser and `collectPickup(..., true)`.

## 3. Sim — `src/sim/mines.ts`

- Add `isGoldCarrier: boolean` to `Mine` (default `false` in `createMines`).
- `spawnWave`: placement bounds use `goldCarrierRadius` when `wave >= goldCarrierMinWave` (conservative margin; bounds consume no RNG, so placement sequence is unchanged; `FALLBACK_POINTS` at ±20 remain inside the gold bounds `40 − 1.9 − 1 = 37.1`). After the placement loop, if `wave >= goldCarrierMinWave`: `goldCount = 1 + (state.rng.next() < 0.5 ? 1 : 0)`, capped at the number of activated slots; pick `goldCount` distinct activated slots by rejection-sampling indices in `[0, count)` against a small local `chosen` array (`spawnWave` is once-per-wave, not a hot loop). Set `isGoldCarrier = true`, `radius = goldCarrierRadius` on those slots. `mineCurrentRadius` already grows to `mine.radius`, so gold carriers grow to 1.9 with the same timing; `checkShipMineCollisions` automatically uses the larger hit radius.
- `checkLaserMineCollisions`: score `isGoldCarrier ? goldCarrierScore : scorePerMine`. On a gold kill, before deactivating, call `spawnPickup(state, bobbedCenter, mine.velocity, state.rng.next() < pickupRepairChance ? 'repair' : 'overcharge')` (bobbed center = the same position used for the hit test). Ship-hit path (`checkShipMineCollisions`) is unchanged — no pod, no score.

## 4. Sim — `src/sim/lasers.ts`

- Effective interval: `overchargeTimer > 0 ? fireInterval / 2 : fireInterval` (0.125 s during Overcharge). Set `ship.fireCooldown` to the effective interval.
- Dual bolts when `overchargeTimer > 0`: spawn two lasers per volley. For `side` of `[-1, +1]`: position = nose + ship-right · `side · overchargeBoltOffset`; direction = base aim direction rotated by `-side · overchargeBoltAngle` about ship-up (diverging: right bolt angles right, left bolt angles left). Scratch sequence (all free after `integrateShip`, which runs before `updateLasers` in `stepSim`): compute `shipRight`/`shipUp`/`shipForward` into `state.scratch.ship.right` / `.up` / `.forward` first; normalize `input.aimDir` (fallback: forward) into `state.scratch.tmpVec2` as the base direction; nose = `ship.position + forward · 2` into `state.scratch.ship.accel`; per side, rotate base direction into `state.scratch.ship.tmpVec` via `quatSetAxisAngle(state.scratch.tmpQuat, up, -side · overchargeBoltAngle)` + `quatRotateVec`, then write position/velocity from `accel`/`tmpVec`. If only one pool slot is free, spawn one bolt and stop. `flags.laserFired = true` once per volley (single laser sound).
- Single-shot path otherwise unchanged.

## 5. Sim — `src/sim/game.ts`

- `SimState`: add `pickups: Pickup[]`, `overchargeTimer: number`, `lastPickupReward: PickupReward | null`, `lastPickupTime: number`. Initialize in `createSimState` (`createPickups(config.pickupPoolSize)`, `0`, `null`, `0`).
- `StepFlags`: add `pickupCollected: PickupReward | null`, `pickupViaLaser: boolean`. Reset both at the top of `stepSim` (before the dying branch).
- `resetSim`: deactivate all pickups, `overchargeTimer = 0`, `lastPickupReward = null`, `lastPickupTime = 0`; also clear `isGoldCarrier` in the existing mine loop (avoids a stale flag on inactive slots).
- `stepSim` normal branch: decrement `overchargeTimer` (clamped at 0) **before** `updateLasers`. Order: `updateLasers` → `updateMines` → `checkLaserMineCollisions` → `checkLaserPodCollisions` → `checkShipMineCollisions` → `updatePickups` (a pod spawned this tick ages/magnets from the next tick). Dying branch: call `updatePickups(state, dt, config)` after `updateMines` (age/drift/bounce only, per §2). Wave-clear check unchanged (mines only; pods survive wave transitions).

## 6. Render — `src/render/mines.ts`

- Extend `createMineRenderer` with a parallel `goldGroups: THREE.Group[]` array (separate top-level groups, not children of the normal groups — a child would inherit the normal group's scale). Each gold group: dark solid octahedron hull + `EdgesGeometry(OctahedronGeometry(config.goldCarrierRadius))` wireframe in gold/amber `0xffcc33`. In `sync`: normal group `visible = mine.active && !mine.isGoldCarrier` (scale `mineCurrentRadius / config.mineRadius` as today); gold group `visible = mine.active && mine.isGoldCarrier` (same bobbed position, scale `mineCurrentRadius / config.goldCarrierRadius`, same tumble rotation). No new renderer file needed.

## 7. Render — new `src/render/pickups.ts`

- `createPickupRenderer(scene, config)` returns `{ sync(state, shipPos: THREE.Vector3, input: InputState) }` (ship end uses the interpolated render position passed from `main.ts`, like the sightline).
- Per pool slot: octahedron wireframe + inner solid octahedron, per-slot cloned materials (colors set by reward: repair green `0x00ff66`, overcharge cyan `0x00ffff` shell / magenta `0xff00ff` inner). Slow spin from `state.time`. Blink in the final `pickupBlinkDuration`: opacity toggles at ~5 Hz (`Math.floor(state.time * 5) % 2 === 0 ? 1 : 0.2`, materials `transparent: true`).
- Tractor tether: one `THREE.Line` per slot (preallocated `Float32Array(6)`, `depthTest: false`, opacity `0.35`, color by reward). Visible only when `pod.active && pod.pulling && input.locked && !state.dying && !state.gameOver` (the `input.locked` gate matters: when unlocked, `stepSim` stops and a stale `pulling` flag would otherwise leave the tether drawn while paused); endpoints = `shipPos` and pod position. Pod end uses sim position (no interpolation — pods move slowly; acceptable).

## 8. Render — `src/render/hud.ts` + `src/style.css`

- `createHud(config)` (pass `config` from `main.ts`; `src/render/hud.test.ts` only tests `reticleToNdc`, so no test call sites change): create `#overcharge-indicator` inside `#hud` with a text span and a bar div.
- `sync(state, input)`: update the indicator **before** the existing `if (!visible) return;` early return (the reticle/nose-dot visibility gate must not hide the timer). Hide entirely when `state.gameOver` (the timer is frozen then). Otherwise: if `overchargeTimer > 0`, show `OVERCHARGE ${Math.ceil(overchargeTimer)}` with bar width `overchargeTimer / overchargeDuration`. Else if `state.lastPickupReward !== null && state.time - state.lastPickupTime < 1.5`, show a flash: `REPAIR CELL` for repair, `OVERCHARGE!` for overcharge (generic by kind — the HUD cannot tell whether a repair restored hull or paid the full-hull bonus). Else hide. Cache the last text to avoid DOM churn; only the bar width updates per frame while active.
- Style: top-center, cyan/magenta neon, 160 px bar, `pointer-events: none`, `z-index` below the fullscreen button.
- `src/render/coreHud.ts`: only fix the stale comment at `rebuildHullLine` ("hull only ever decreases" → hull can now increase via repair). No behavior change.

## 9. Audio — `src/audio/soundMath.ts` + `src/audio/sound.ts`

- `soundMath` (mirror existing patterns): `PICKUP_CHIME_TONES: readonly LockChirpTone[]` — rising `[{660, 0, 0.09}, {880, 0.08, 0.09}, {1320, 0.16, 0.18}]`, gain `0.15` (same shape as `LOCK_CHIRP_TONES`). `tractorHumParams(distance, range): { freq, gain } | null` — null when distance is non-finite or `> range` (mirrors `sirenParams`); otherwise `freq: 60 + (1 − distance / range) · 40`, `gain: 0.02 + (1 − distance / range) · 0.05`. `nearestPullingPodDistance(state, range): number` — structural type like `NearestMineState` (`{ ship: { position: Vec3 }; pickups: readonly Pickup[] }`), min distance to an active `pulling` pod, `Infinity` if none.
- `sound.ts`: `playPickupChime()` (one-shot, scheduled from `PICKUP_CHIME_TONES`, modeled on `playLockChirp`) called in `step()` when `flags.pickupCollected !== null` (after the `if (!ctx || muted) return;` guard). Tractor hum: add a `TractorVoice` (sine osc + gain, gain 0) created in `ensure()`; in `sync()`, if `input.locked && !state.dying && !state.gameOver` and a pulling pod exists, ramp freq/gain via `setTargetAtTime` from `tractorHumParams`; otherwise ramp gain to 0. Stop the osc in `dispose()`. Non-positional (listener is at the ship).

## 10. Wiring — `src/main.ts`

- `createHud(config)`; `const pickupRenderer = createPickupRenderer(scene, config)`; call `pickupRenderer.sync(state, renderPos, input)` in the frame loop after `mineRenderer.sync(...)` (unconditionally, like the other renderers — the `input.locked` gate lives inside the renderer). No other changes.

## 11. Tests

- New `src/sim/pickups.test.ts`: wave 1 has no gold carriers; waves 2–12 have 1–2 distinct gold carriers with `radius === 1.9`; laser-killing a gold carrier scores `+200` and spawns a pod at the bobbed center with the carrier's velocity (stub `state.rng = { next: () => 0.1 }` → repair, `{ next: () => 0.9 }` → overcharge); pod expires at 10 s; magnet pull accelerates toward the ship and damping bounds speed; contact collection repairs hull when damaged, awards `+500` when full, sets `overchargeTimer = 8` and `+250` for overcharge; laser collection halves score (`250` / `125`) but grants full effect; no magnet/collection while `dying`; `resetSim` clears pods, overcharge, and `isGoldCarrier`.
- `src/sim/lasers.test.ts`: fix the existing cooldown test — change the loop from 10 to **15** `updateLasers` ticks (with `fireInterval 0.25`, 14 would land exactly on `0.25 − 15·dt`, which floating-point subtraction may leave as a tiny positive epsilon and block the shot; 15 is float-safe). Add: Overcharge (`overchargeTimer > 0`) fires 2 bolts with cooldown `0.125`, positions offset `±0.9` along ship-right, right bolt `velocity.x > 0` / left `< 0` (identity orientation, aim −Z).
- Extend `src/audio/soundMath.test.ts`: `PICKUP_CHIME_TONES` frequencies strictly rising, `tractorHumParams` null beyond range / `Infinity` and endpoints at 0/range, `nearestPullingPodDistance` returns `Infinity` with no pulling pod.

## 12. Docs

- `ARCHITECTURE.md`: Mines & waves (gold carriers), new Pickups & Overcharge section (sim/render/audio/HUD), config table entries.
- `README.md`: mention gold carriers, pickup pods, and Overcharge in the gameplay description.

## Verification

1. `npm run typecheck`, `npm test`, `npm run build` — all pass (note the `lasers.test.ts` cooldown fix in §11).
2. Manual (`npm run dev`): reach Wave 2 and confirm 1–2 gold octahedra; laser-kill one → pod appears, drifts, magnet-pulls within 13 u with tether line + hum; contact collects (hull icon reappears on repair, or dual bolts + DOM timer on overcharge); laser-hit a pod from range → half points; pod blinks and expires at 10 s; base fire rate is visibly slower (0.25 s) and halves during Overcharge.

## Risks / edge cases

- `checkLaserPodCollisions` runs after `checkLaserMineCollisions`, so a pod spawned this tick can be laser-collected by a *different* laser the same tick — acceptable (killer laser is already deactivated).
- Overcharge timer pauses during the death hold (decrement only in the normal branch) — intentional.
- Pod wall bounces record wall flash via `collideArenaSphere` — consistent with mines.
- `spawnWave` gold-slot selection consumes RNG after placement, so existing wave-count/constraint tests are unaffected.
