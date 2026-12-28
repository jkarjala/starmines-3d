# Overcharge stacking, wave-gated repair drops, full-hull bonus

## Goal

- Each overcharge pickup permanently (for the run) raises the overcharge grant by 5s, capped at 60s total; the level carries across waves.
- Waves 2–5 drop only overcharge pods; waves ≥6 drop repair pods with 25% chance.
- Collecting a repair pod at full hull shows `BONUS FOR EXTRA REPAIR CELL` in the HUD and awards double points.

## Confirmed decisions

1. **Persistent level refresh** (not additive-to-remaining): `SimState.overchargePickups` increments per overcharge collection; grant = `min(60, 15 + 5 × count)` → 1st = 20s, 2nd = 25s, …, 9th+ = 60s. Refresh never reduces the timer (durations are monotonic). Counter resets only in `createSimState`/`resetSim` — never on wave advance, `debugAdvanceWave`, death/respawn. Laser-collected overcharge counts the same as contact (full effect, as today).
2. **Wave gate**: `pickupRepairChance` 0.20 → 0.25, new `pickupRepairMinWave = 6`. Waves < 6 always drop `'overcharge'` and consume **no** RNG roll (short-circuit); waves ≥ 6 roll `state.rng.next() < 0.25`. Reward is fixed at kill time from the then-current `state.wave`.
3. **Full-hull double points**: contact 500 → 1000, laser 250 → 500 (double the full-hull award, laser halving still applies). Damaged-hull repair unchanged: +1 hull, 0 points.
4. **HUD bonus**: new `SimState.lastPickupFullHullBonus` flag; HUD shows `BONUS FOR EXTRA REPAIR CELL` (uppercase, matching existing HUD style) for the existing 1.5s flash window, overriding the overcharge countdown/bar. Damaged-hull repair still shows `REPAIR CELL`.

## Current state (evidence)

- `src/sim/config.ts:83-86` — `pickupRepairChance: 0.2`, `pickupRepairScore: 500`, `pickupOverchargeScore: 250`, `overchargeDuration: 15`.
- `src/sim/pickups.ts:59-76` — `collectPickup`: repair at full hull pays `pickupRepairScore` (halved via laser); overcharge sets `overchargeTimer = config.overchargeDuration` flat.
- `src/sim/mines.ts:289-299` — gold-carrier kill rolls `state.rng.next() < config.pickupRepairChance` unconditionally.
- `src/sim/game.ts:71-73,104-106,160-162` — `overchargeTimer`, `lastPickupReward`, `lastPickupTime`; `resetSim` clears them. Wave advance (`src/sim/game.ts:282-290`) does not touch the timer.
- `src/render/hud.ts:77-95` — overcharge countdown takes precedence over the 1.5s pickup flash; bar fraction uses `config.overchargeDuration` (15) as denominator, which would clamp at 100% once the timer can reach 60s.
- `src/sim/lasers.ts:69` — overcharge is purely `overchargeTimer > 0`; no change needed there.

## Tasks

### 1. Config — `src/sim/config.ts`

- Change `pickupRepairChance` to `0.25`; add `pickupRepairMinWave: 6`, `overchargeStackIncrement: 5`, `overchargeMaxDuration: 60` (declare in `SimConfig` interface and `DEFAULT_CONFIG`).
- Add exported pure helper (single source of truth for sim + HUD):

  ```ts
  export function overchargeDurationForCount(config: SimConfig, count: number): number {
    return Math.min(config.overchargeMaxDuration, config.overchargeDuration + config.overchargeStackIncrement * count);
  }
  ```

### 2. Sim state — `src/sim/game.ts`

- Add `overchargePickups: number` and `lastPickupFullHullBonus: boolean` to `SimState`.
- Initialize `0` / `false` in `createSimState`; reset both in `resetSim`.
- Do **not** touch them in `stepSim` wave-advance, `debugAdvanceWave`, or `respawnShip` (death) — this is what makes the level carry over waves.

### 3. Collection — `src/sim/pickups.ts` (`collectPickup`)

- Overcharge branch: `state.overchargePickups += 1; state.overchargeTimer = overchargeDurationForCount(config, state.overchargePickups);` (import helper from `./config`). Score unchanged (250 contact / 125 laser).
- Repair branch: if `hull < startHull`, `hull += 1` and `lastPickupFullHullBonus = false`; else award double: `const bonus = config.pickupRepairScore * 2; state.score += viaLaser ? Math.floor(bonus / 2) : bonus;` and `lastPickupFullHullBonus = true`.
- Set `lastPickupFullHullBonus = false` on every non-full-hull collection (including overcharge) so a stale bonus never lingers into the next flash window. Keep existing `lastPickupReward`/`lastPickupTime`/`flags` assignments.

### 4. Drop roll — `src/sim/mines.ts` (`checkLaserMineCollisions`)

- Replace the unconditional roll with the short-circuit gate:

  ```ts
  state.wave >= config.pickupRepairMinWave && state.rng.next() < config.pickupRepairChance ? 'repair' : 'overcharge'
  ```

  (No `rng.next()` call on waves < 6.)

### 5. HUD — `src/render/hud.ts`

- Reorder the indicator logic: first, if `!gameOver && state.lastPickupFullHullBonus && state.time - state.lastPickupTime < 1.5`, show `BONUS FOR EXTRA REPAIR CELL` with `barFraction = null`; then the existing overcharge countdown; then the existing pickup flash (`REPAIR CELL` / `OVERCHARGE!`).
- Bar denominator: `overchargeDurationForCount(config, state.overchargePickups)` instead of `config.overchargeDuration` (guard `> 0` as today). Import the helper from `../sim/config`.
- No CSS change needed (reuses `#overcharge-indicator`).

### 6. Tests — `src/sim/pickups.test.ts` (update + add)

Update existing expectations broken by the new rules:

- `magnet-pulls … collects on contact`: `overchargeTimer` 15 → 20 (first pickup).
- `laser collection awards half score…`: overcharge timer 15 → 20; repair-at-full-hull score 250 → 500 (laser double).
- `re-collecting overcharge refreshes the timer`: expected 15 → 20.
- `repair restores hull, or pays bonus score at full hull`: full-hull contact score 500 → 1000.
- `repair roll below pickupRepairChance drops a repair pod`: set `state.wave = 6` first (wave 0 is now forced overcharge).
- `resetSim pickups` test: also assert `overchargePickups === 0` and `lastPickupFullHullBonus === false` after reset.

Add new tests:

- Stacking: successive `collectPickup` overcharge grants 20, 25, 30, … and caps at 60 (collect 9+ times); collecting while `overchargeTimer` is partially elapsed refreshes to the new higher duration.
- Persistence: collect an overcharge, advance a wave via `stepSim` (deactivate all mines), assert `overchargePickups` unchanged and next grant continues the sequence; `resetSim` clears it.
- Wave gate: with `rng.next() => 0.1`, wave 2–5 gold kill drops `overcharge`; wave 6 drops `repair`; boundary `0.25` drops `overcharge` (strict `<`), `0.24` drops `repair`.
- Full-hull bonus flag: contact and laser full-hull repair set `lastPickupFullHullBonus === true` and award 1000 / 500; damaged-hull repair and overcharge collection set it `false`.

### 7. Docs

- `ARCHITECTURE.md` Gold Carriers & pickup pods section: replace the stale 20% / 8s description with wave-gated 25% (≥6 only), stacking `min(60, 15 + 5×count)` persisting across waves, and full-hull double points + HUD bonus message.
- `README.md` pickup paragraph (~lines 110–112): same corrections (also fix the stale 8s/10s figures if still present).

## Risks / notes

- RNG stream changes on waves 2–5 (no roll consumed). Mine layouts are unaffected: `seedWaveRng` reseeds per wave and the roll happens after `spawnWave`. The per-wave determinism constraint (`debug=N` ≡ natural run) still holds.
- HUD is DOM-only and has no unit-test harness (`src/render/hud.test.ts` covers only `reticleToNdc`); verify the bonus message by `typecheck`/`build` plus manual play. The duration formula itself is unit-tested via `collectPickup` and the config helper.
- `overchargePickups` increments unbounded; the cap lives in `overchargeDurationForCount`, so HUD and sim cannot diverge.

## Out of scope

Overcharge fire rate / bolt offset, pickup lifetime/magnet, gold-carrier count, sound, score/wave core-HUD rendering.

## Validation

```sh
npm run typecheck
npm test
npm run build
```
