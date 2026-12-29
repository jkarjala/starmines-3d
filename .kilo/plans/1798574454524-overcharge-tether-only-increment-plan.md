# Overcharge: only tether pickups increase the total; shots only re-activate it

## Goal

Split overcharge collection by method. A tether/contact pickup increases the
run's achieved overcharge total and activates overcharge for that new total.
Shooting a pod activates (or refreshes) overcharge for the *current* total
without increasing it.

## Current behavior (verified)

- `src/sim/pickups.ts:60-82` — `collectPickup(state, config, pod, viaLaser)`
  treats both paths identically for overcharge: `overchargePickups += 1` and
  `overchargeTimer = overchargeDurationForCount(config, overchargePickups)`.
  Score is halved when `viaLaser` (125 vs 250).
- Callers: contact collection in `updatePickups` (`src/sim/pickups.ts:128`,
  `viaLaser=false`); laser hits in `checkLaserPodCollisions`
  (`src/sim/pickups.ts:146`, `viaLaser=true`).
- `overchargeDurationForCount` (`src/sim/config.ts:196-204`) =
  `min(60, 15 + 5 × count)`; count 0 → 15 s, 1 → 20 s, 9+ → 60 s.
- `SimState.overchargePickups` (`src/sim/game.ts:102`) is the achieved-total
  counter; reset only in `createSimState`/`resetSim` (`src/sim/game.ts:140,212`).
  The HUD bar denominator already uses `overchargeDurationForCount(config,
  state.overchargePickups)` (`src/render/hud.ts:83`), so no HUD change is needed.
- Contact always follows magnet pull in practice (contact radius ≈ 2.2 u <
  magnet range 13 u; `pulling` is set before the contact check each tick), so
  the `viaLaser` flag alone distinguishes tether pickups.

## Decisions (confirmed with user)

1. **Shoot at count 0:** activate the base 15 s
   (`overchargeDurationForCount(config, 0)`), without incrementing the count.
2. **Shoot while active/partially elapsed:** refresh `overchargeTimer` to the
   full current total unconditionally. This never shortens the timer (the
   timer only decays from a previous total and totals are monotonic).
3. **Tether definition:** `viaLaser === false` only. No `pod.pulling` gate.
4. **Scope:** laser score stays halved (125); repair pickups unchanged
   (full effect via laser, halved score). No new state field or config value.

## Implementation

### 1. `src/sim/pickups.ts` — `collectPickup` overcharge branch only

Replace the unified branch (lines 76-81) with:

```ts
} else {
  if (!viaLaser) state.overchargePickups += 1;
  state.overchargeTimer = overchargeDurationForCount(config, state.overchargePickups);
  state.lastPickupFullHullBonus = false;
  state.score += viaLaser ? Math.floor(config.pickupOverchargeScore / 2) : config.pickupOverchargeScore;
}
```

No other sim/render code changes: `updatePickups`, `checkLaserPodCollisions`,
`game.ts`, `config.ts`, and `hud.ts` are untouched. Zero-allocation hot-loop
rules are unaffected (no new allocations or state).

### 2. Tests — `src/sim/pickups.test.ts`

Update the one existing test that encodes the old behavior and add coverage:

- **Update** `laser collection awards half score but grants the full effect`
  (lines 186-213): the laser overcharge assertion changes from
  `overchargeDurationForCount(DEFAULT_CONFIG, 1)` (20) to
  `overchargeDurationForCount(DEFAULT_CONFIG, 0)` (15), and assert
  `state.overchargePickups` stays `0`. Keep the repair-via-laser assertions.
- **Add** laser-after-tether test: tether-collect one overcharge
  (`overchargePickups === 1`, timer 20), then laser-collect another pod →
  `overchargePickups` still `1`, timer refreshed to 20 (not 25), score +125.
- **Add** laser-refresh-while-elapsed test: set `overchargePickups = 2` and
  `overchargeTimer = 1`, laser-collect → timer becomes 25, count stays 2.
- **Add** repeated-shots test (optional but cheap): two consecutive laser
  collections from count 0 both give 15 s and count stays 0.
- Existing tests must keep passing unchanged: contact stacking
  (`stacks overcharge duration by 5s per pickup, capped at 60s`), persistence
  across waves, `updatePickups` magnet/contact, `overchargeDurationForCount`.

### 3. Docs

- `ARCHITECTURE.md:257-261` — rewrite the overcharge-stacking paragraph:
  only contact/tether collection increments `overchargePickups`; laser
  collection sets the timer to `overchargeDurationForCount` of the current
  count without incrementing (base 15 s at count 0).
- `README.md:139-143` — qualify the stacking sentence: tether pickups stack
  the total; shooting a pod re-activates the current total without extending it.

## Validation

Run from repo root (per `AGENTS.md`):

```bash
npm run typecheck
npm test
npm run build
```

All three must pass. No WebGL/render tests exist or are needed; the change is
pure `src/sim/` logic.

## Out of scope

- Repair pickup behavior, laser score values, config durations/caps.
- HUD changes (denominator already matches the new semantics).
- Any `pod.pulling`-based gating or new state fields.
