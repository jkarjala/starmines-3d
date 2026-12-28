# Plan: `#debug=N` wave layout identical to natural wave N

## Goal
`#debug=N` must spawn the exact same mine layout (count, positions,
velocities, bob axes/phases, radii, Gold Carrier slots) as wave N
reached by playing from the beginning — regardless of prior kills,
deaths, resets, or ship position. Player state (hull/score/time) still
resets on a debug start; only the wave layout is identical.

## Decisions (resolved with user)
- **Exact layout**, not just same rules/count.
- **Per-wave seed**: reseed `state.rng` from a wave-derived seed before
  every wave spawn, in normal play too. Wave layouts become fixed
  across players/sessions (accepted trade-off).
- **Config initial global seed = constant 42** (`initialSeed`).
- **Spawn clearance anchored to the fixed spawn point**
  (`config.spawnPosition`), not the ship's current position, so the
  layout is a pure function of the wave number. Accepted trade-off: a
  mine may spawn <15 u from a ship that flew far from spawn (mitigated
  by the 1 s growth + 1.1 s fanfare hold).
- **Reseed at spawn call sites, not inside `spawnWave`**: tests inject
  `state.rng` then call `spawnWave` directly (`src/sim/mines.test.ts:10-16`,
  `src/sim/pickups.test.ts:11-17`); an unconditional reseed would
  clobber that.

## Current divergence (evidence)
- `createSimState` seeds one sequential RNG (`src/sim/game.ts:125`,
  hardcoded `12345`); `resetSim` deliberately does not reseed
  (`src/sim/game.ts:197-200`), so `#debug=N` draws from a fresh stream.
- Gold-kill pickup rolls consume `state.rng` during play
  (`src/sim/mines.ts:287`), shifting the stream before natural wave N.
- `spawnWave` rejection-samples ≥15 u from `state.ship.position`
  (`src/sim/mines.ts:136-139`); natural spawns use wherever the ship is.

## Tasks

1. **Config** — `src/sim/config.ts`: add `initialSeed: number` to
   `SimConfig`; set `initialSeed: 42` in `DEFAULT_CONFIG`.

2. **Wave seeding + spawn anchor** — `src/sim/mines.ts`:
   - Add exported `seedWaveRng(state, config)`:
     `state.rng = createRng(config.initialSeed + Math.imul(state.wave, 0x9e3779b9))`
     (`createRng` applies `>>> 0`, so overflow wraps safely).
   - In `spawnWave`, measure the ≥15 u clearance against
     `config.spawnPosition` instead of `state.ship.position`
     (lines 136-138). Update the header comment (lines 100-106):
     "≥15 u from the ship" → "≥15 u from the spawn point".
   - Do **not** reseed inside `spawnWave`.

3. **Call sites** — `src/sim/game.ts`:
   - `createSimState`: `rng: createRng(config.initialSeed)` (replaces
     hardcoded `12345`).
   - `resetSim`: call `seedWaveRng(state, config)` after `state.wave`
     is set (line 168) and before `spawnWave` (line 200). Replace the
     stale "rng is intentionally not reseeded" comment.
   - `stepSim` wave-advance (lines 282-284): call `seedWaveRng` after
     `state.wave += 1`, before `spawnWave`. This also covers the
     first-step wave 0→1 spawn.
   - `debugAdvanceWave` (lines 302-308): call `seedWaveRng` after
     `state.wave += 1`, before `spawnWave`.

4. **Tests** — `src/sim/game.test.ts` (add; keep all existing tests
   passing unchanged):
   - Helper comparing active mines field-by-field: `position`,
     `velocity`, `bobAxis`, `bobPhase`, `radius`, `isGoldCarrier`,
     `spawnAge`.
   - `resetSim(state, config, 3)` layout equals a natural run:
     `resetSim(..., 1)`, deactivate all mines + `stepSim` → wave 2,
     deactivate all + `stepSim` → wave 3 (no input, ship stays at
     spawn). Compare layouts.
   - Same equality when the ship is teleported away (e.g.
     `(20, 0, 0)`) before the wave-2→3 advance — proves the
     spawn-point anchor.
   - Two successive `resetSim(state, config, 3)` calls produce
     identical layouts (previously they differed).
   - No changes needed in `mines.test.ts` / `pickups.test.ts`:
     direct `spawnWave` calls keep their injected RNG.

5. **Docs**:
   - `ARCHITECTURE.md` lines 96-98: clearance from spawn point, not
     ship; lines 117-118: per-wave seeding from `config.initialSeed`
     (42) at every spawn call site.
   - `README.md` debug section: note `#debug=N` reproduces wave N's
     layout exactly as played from the beginning.

## Validation
- `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build` all pass.
- Manual: load `#debug=3` and a fresh run advanced to wave 3 — mine
  positions/gold slots match; restart with `#debug=3` again — same
  layout.

## Risks / out of scope
- Wave layouts are now deterministic for every player/session (by
  design). Mines may spawn <15 u from a live ship far from spawn
  (accepted; growth + fanfare hold give reaction time).
- Out of scope: reproducing hull/score/time of a natural run; god/dual
  interactions; persisting layouts across sessions.
