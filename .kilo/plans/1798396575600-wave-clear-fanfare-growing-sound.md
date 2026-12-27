# Wave-clear fanfare + mine-growing sound

## Goal
- Play a wave-scaled fanfare when a wave is cleared.
- Play a continuous rising voice while new mines grow, but only after the fanfare finishes: mine growth itself is held for the fanfare duration.

## Current state (verified)
- `src/sim/game.ts:232-235` — `stepSim` sets `flags.waveCleared = true` and calls `spawnWave` when all mines are inactive. This also fires on the first step from a fresh `createSimState` (wave 0 → 1, initial spawn, not a clear). `resetSim` (`src/sim/game.ts:160`) spawns wave 1 directly without setting the flag.
- `src/sim/mines.ts:104-162` — `spawnWave` activates mines with `spawnAge = 0`; `updateMines` (`src/sim/mines.ts:172-186`) advances `spawnAge` up to `config.mineGrowDuration` (1 s, `src/sim/config.ts:62`), then drifts. Growing mines stay at their spawn position. `updateMines` runs in both the normal and `dying` branches of `stepSim`.
- `src/audio/sound.ts` — `createSoundEngine()` takes no config; `step(state, input)` handles one-shots (`laserFired`, `wallBounceSpeed`, explosion rising edge), `sync(state, input)` handles continuous thrust/siren/lock chirps. `src/main.ts:45,246,265` wires `createSoundEngine()`, `sound.step` per sim tick, `sound.sync` per frame.
- `src/audio/soundMath.ts` — pure, Node-testable effect parameters; all new math goes here.

## Decisions (confirmed with user)
1. Growing sound = **continuous rising voice** while any mine is growing (not a one-shot).
2. Fanfare = **ascending arpeggio + final chord, wave-scaled** (triangle wave).
3. Fanfare gated on `wave > 1` (skip initial wave-1 spawn); growth is **held until the fanfare is over** (sim-side hold, not just audio delay).
4. Single config source of truth: `fanfareDuration: 1.1` — sim hold timer and fanfare total duration both derive from it.

## Tasks

### 1. Config — `src/sim/config.ts`
- Add `fanfareDuration: number` to `SimConfig` and `DEFAULT_CONFIG` with value `1.1`.

### 2. Sim hold — `src/sim/game.ts`, `src/sim/mines.ts`
- Add `spawnHoldTimer: number` to `SimState`; initialize `0` in `createSimState` and `resetSim`.
- In `stepSim` wave-clear branch: only when the new `state.wave >= 2` (a real clear, not the wave 0 → 1 initial spawn), set `state.spawnHoldTimer = config.fanfareDuration` after `spawnWave`. Keep `flags.waveCleared = true` as-is.
- In `updateMines`: at entry, if `state.spawnHoldTimer > 0`, decrement by `dt`; while it remains `> 0`, skip `spawnAge` advancement for growing mines (they stay at spawn position, as growing mines already do). Non-growing mines drift/bounce normally. Decrement happens once per `stepSim` (both normal and `dying` branches call `updateMines` once). Guard `dt` handling so the timer never goes below 0 in observable state (clamp or allow the final step to proceed normally once `<= 0`).

### 3. Pure math — `src/audio/soundMath.ts`
- `shouldPlayFanfare(state)`: `state.flags.waveCleared && state.wave > 1`.
- `fanfareNotes(wave, totalDuration)`: returns `FanfareTone[]` (`freq`, `offset`, `duration`, `gain`) plus the final chord tones. Base arpeggio C5 523.25 → E5 659.25 → G5 783.99 → C6 1046.5; wave ≥ 3 appends C7 2093. Stagger `= totalDuration * 0.08 * (1 - min(wave - 1, 4) * 0.03)` (faster on higher waves, never below 0.88× base). Note duration `= totalDuration * 0.16`, gain 0.15. Final chord = last three arpeggio tones, starting at the last note's offset, held until `totalDuration` (duration `= totalDuration - lastOffset`), gain 0.12 each. Invariant: every tone ends at or before `totalDuration`.
- `mineGrowthProgress(mines, duration)`: max `spawnAge / duration` clamped to `[0, 1]` over active mines with finite `spawnAge < duration`; `null` when none are growing (including `duration <= 0`).
- `growingParams(progress)`: `{ freq: 180 + 340 * progress, gain: 0.12 * progress }` (gain 0 at progress 0).

### 4. Engine — `src/audio/sound.ts`
- Change factory to `createSoundEngine(config: SimConfig)`; read `config.mineGrowDuration` and `config.fanfareDuration` internally. `step`/`sync` signatures unchanged.
- Add a `GrowingVoice` (triangle oscillator → gain → master, gain 0 initially) created in `ensure()`, stopped in `dispose()`.
- `playFanfare(wave)`: schedule `fanfareNotes(wave, config.fanfareDuration)` as triangle oscillators with per-tone gain envelopes (setValueAtTime → exponentialRamp to 0.001), following the existing `playLockChirp` pattern.
- In `step()`: after the existing one-shots, `if (shouldPlayFanfare(state)) playFanfare(state.wave)` (inside the existing `!ctx || muted` guard).
- In `sync()`: drive the growing voice — silent (fade gain to 0) when `!input.locked`, `state.spawnHoldTimer > 0`, or `mineGrowthProgress` is `null`; otherwise `setTargetAtTime` freq/gain from `growingParams(progress)` (time constant 0.05). No allocation in the continuous path.

### 5. Wiring — `src/main.ts`
- `createSoundEngine(config)` (line 45). No other changes needed.

### 6. Tests
- `src/audio/soundMath.test.ts`: fanfare ascending, ends ≤ total duration, wave ≥ 3 has an extra note, stagger non-increasing with wave; `shouldPlayFanfare` false for wave 1 / flag false, true for wave ≥ 2; `mineGrowthProgress` null when none growing / inactive / `Infinity` sentinel, 0 at spawn, 1 at duration; `growingParams` freq/gain monotonic, gain 0 at 0.
- `src/sim/game.test.ts` / `src/sim/mines.test.ts`: wave clear sets `spawnHoldTimer` to `config.fanfareDuration`; initial wave-1 spawn sets no hold; `updateMines` freezes `spawnAge` while hold > 0, decrements it, and resumes growth after expiry; `resetSim` leaves hold at 0.

### 7. Docs
- `README.md` Sound section and `ARCHITECTURE.md` Sound section: fanfare on wave clear (growth held 1.1 s), growing voice rising with `spawnAge`.

## Edge cases
- Initial load / Enter-restart: `resetSim` spawns wave 1 with hold 0 → mines grow immediately, no fanfare. First `stepSim` from `createSimState` (wave 0 → 1) → no fanfare, no hold.
- `dying` / `gameOver`: `stepSim` early-returns before the wave-clear check, so no fanfare/hold; `updateMines` still ticks down an active hold during `dying`.
- Multiple sim ticks per frame: `sound.step` runs per tick, flag is per-step, so fanfare fires exactly once.
- Muted / no `AudioContext`: existing guards apply; sim hold still runs (growth timing is sim state, independent of audio availability).
- Pause (pointer unlock): `sync` fades the growing voice to 0; `spawnAge` is frozen because `stepSim` doesn't run.

## Validation
- `npm run typecheck`, `npm test`, `npm run build` all pass.
- Manual: clear a wave → fanfare plays, mines visibly frozen ~1.1 s, then rising voice as they grow; initial load → no fanfare, wave 1 grows immediately; `M` mutes both; unlocking pointer mid-grow fades the voice.

## Out of scope
- Per-mine spawn sounds, fanfare on restart, runtime-configurable fanfare duration, visual changes.
