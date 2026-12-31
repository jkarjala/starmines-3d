# Plan: Data-Driven Wave Progression, 3-Tier Hunters, Boss-Only Waves

## Context / current state (verified)

- `src/sim/mines.ts:118-206` `spawnWave`: count `min(4+wave, 12)`; gold carriers if `wave >= config.goldCarrierMinWave` (2), 1–2 via RNG.
- `src/sim/enemies.ts:122-135` `hunterCount`: lancer waves 4–7, skirmisher 8–11, one each 12–15, 2 each 16+; `Enemy` (`enemies.ts:14-28`) has no `tier`; two-hit via `coreDestroyed` (`checkLaserHunterCollisions`, `enemies.ts:681-707`); `fireSkirmisherBolt` aims at ship position (`:427-451`); lancer lock snapshots ship position (`:588-597`).
- `src/sim/boss.ts:77-80` `bossMineCountForWave`: 2 on wave 4, +1 per boss, cap 16; `launchMine` inlines velocity lead (`:160-197`); no behavior/twin/enrage/supply state. Boss on every wave `% 4 === 0`.
- `src/sim/game.ts:256-259, 379-389, 402-411`: all three spawn sites call `seedWaveRng → spawnWave → spawnHunters → spawnBoss`. Wave-clear already requires no active mines + no active hunters + `!boss.active` (`game.ts:379`). **No `game.ts` change needed** if the three spawn functions consult the spec internally.
- `src/render/enemies.ts:101-182, 204-264`: pooled disc (skirmisher) / ball (lancer) groups, `coreMeshes` hidden when `coreDestroyed`; no tier, no lock line.
- `src/sim/vec3.ts` has only basic vector ops; no lead helper. `src/sim/config.ts:17-99, 101-194` has no boss supply/twin/enrage tuning fields.

## Decisions (resolved with user)

1. **Wave table** — recommended table (below). Supersedes current `hunterCount` schedule (waves 4–7 lancer-only) and `min(4+N,12)` mine formula.
2. **Boss behaviors** — Boss 1 (W4): standard. Boss 2 (W8): twin-salvo ±0.12 rad + orbit-speed sign flip on each hit that starts a shrink. Boss 3 (W12): enrage ×1.6 orbit speed (once) when orbiting mines fall below 50% of initial. W16+: `enragedTwinSalvo`. Supply: every 14 s after growth (frozen during `spawnHoldTimer`), eject 1 gold-carrier mine from boss position with boss velocity into the `state.mines` pool, max 1 active supply mine, auto-deactivated on boss death.
3. **Lead helper + tiers** — pure `computeLeadTarget` in `src/sim/vec3.ts`; `boss.ts launchMine` refactored onto it. Only Tier 3 leads: skirmisher bolt with `enemyBoltSpeed` from bolt spawn pos; lancer `lockedTarget` with `lancerDashSpeed` from lancer pos. Tier 1/2 keep point aim. Scores: Tier 1 = base (skirmisher 300 / lancer 400), Tier 2 = ×1.5 (450/600), Tier 3 = ×2 (600/800). Tier 1 spawns `coreDestroyed = true` (existing else-branch kills on first hit, explosion + score); Tier 2/3 spawn `coreDestroyed = false` (existing two-hit path unchanged).
4. **Spec signature** — config-aware: `getWaveSpec(wave: number, config: SimConfig = DEFAULT_CONFIG): WaveSpec`. Gold via `goldCarrierMin`/`goldCarrierMax` rolled with `state.rng` after placement. Caps from `config` (`bossMaxMines`, `minePoolSize`, `enemyPoolSize`).
5. **Tier-3 render** — gold/white inner core + outer halo ring for Tier 3 only (core hidden after first hit, halo persists while active); dashed gold lock line only for Tier-3 lancers in `lock`. Tier 1/2 visuals unchanged.
6. **17+ formula** — boss waves (`wave % 4 === 0`, wave ≥ 16) are boss-only; other waves cycle by `wave % 4`: `%4===1` → [skirm T3, skirm T2, lancer T3, lancer T2]; `%4===2` → [skirm T2, skirm T3, lancer T2, lancer T3]; `%4===3` → all Tier 3. Non-boss 17+: 12 mines, gold 1–2.

## Wave table (hand-authored, Waves 1–16)

| Wave | Mines | Gold | Hunters (pool order: skirmishers, then lancers) | Boss |
|---|---|---|---|---|
| 1 | 5 | 0 | — | — |
| 2 | 6 | 1 | — | — |
| 3 | 8 | 1–2 | — | — |
| 4 | 0 (boss-only) | 0 | — | 4 mines, `standard` |
| 5 | 8 | 1–2 | 1× skirm T1 | — |
| 6 | 8 | 1–2 | 1× lancer T1 | — |
| 7 | 8 | 1–2 | 1× skirm T1, 1× lancer T1 | — |
| 8 | 0 (boss-only) | 0 | — | 6 mines, `twinSalvo` |
| 9 | 9 | 1–2 | 1× skirm T2 | — |
| 10 | 9 | 1–2 | 1× lancer T2 | — |
| 11 | 9 | 1–2 | 1× skirm T2, 1× lancer T2 | — |
| 12 | 0 (boss-only) | 0 | — | 8 mines, `enraged` |
| 13 | 10 | 1–2 | 1× skirm T3, 1× lancer T2 | — |
| 14 | 10 | 1–2 | 1× skirm T2, 1× lancer T3 | — |
| 15 | 10 | 1–2 | 1× skirm T3, 1× lancer T3 | — |
| 16 | 0 (boss-only) | 0 | — | 10 mines, `enragedTwinSalvo` |

17+: non-boss as decision 6; boss mine count `min(config.bossMaxMines, 10 + 2 * ((wave - 16) / 4))` (16:10, 20:12, 24:14, 28+:16).

## `WaveSpec` shape (`src/sim/waves.ts`, new)

```ts
export type HunterKind = 'skirmisher' | 'lancer';
export type HunterTier = 1 | 2 | 3;
export type BossBehavior = 'standard' | 'twinSalvo' | 'enraged' | 'enragedTwinSalvo';
export interface HunterSpec { kind: HunterKind; tier: HunterTier; }
export interface BossSpec { mineCount: number; behavior: BossBehavior; supplyInterval: number; }
export interface WaveSpec {
  wave: number; mineCount: number; goldCarrierMin: number; goldCarrierMax: number;
  hunters: readonly HunterSpec[]; boss: BossSpec | null; bossOnly: boolean;
}
export const TIER_SCORE_MULTIPLIER: Record<HunterTier, number> = { 1: 1, 2: 1.5, 3: 2 };
```

Rules: clamp `wave` to `Math.max(1, Math.floor(wave))`; hand-authored table for 1–16 via a lookup array; `wave >= 17` formula above; clamp `mineCount` to `config.minePoolSize`, hunters truncated to `config.enemyPoolSize`, `boss.mineCount` to `config.bossMaxMines`. Pure, no RNG, no Three.js imports.

## Batches

### Batch 1 — Foundations (sim only, 3 source files) — INDEPENDENT base
- `src/sim/config.ts:17-99, 101-194` — add `bossSupplyInterval: 14`, `bossTwinSalvoSpread: 0.12`, `bossEnrageMultiplier: 1.6`, `bossEnrageFraction: 0.5` to `SimConfig` + `DEFAULT_CONFIG`.
- `src/sim/vec3.ts:80-84` — add pure `computeLeadTarget(out, targetPos, targetVel, sourcePos, projectileSpeed)`: `speed <= 0` → copy `targetPos`; else `out = targetPos + targetVel * (length(targetPos - sourcePos) / speed)`. Out-param, zero allocation.
- `src/sim/waves.ts` (new, ~120 lines) — types + `getWaveSpec` per table/formula above.
- Tests: `src/sim/waves.test.ts` (new) — every wave 1–16 exactly; 17, 18, 19, 20, 24, 28, 100; `bossOnly` flags; gold ranges; hunter order/tiers; clamps with a small custom config; `wave < 1` clamps to 1. `src/sim/vec3.test.ts` — zero speed, stationary target, moving target, aliasing-safe (out === targetPos not required; keep distinct-out tests only).
- Depends on: nothing. Unblocks Batches 2, 3.

### Batch 2 — Mines + Hunters (sim only, 2 source files) — DEPENDS on Batch 1; parallel with Batch 3
- `src/sim/mines.ts:118-206` — `spawnWave` reads `getWaveSpec(state.wave, config)`: `count = spec.mineCount` (0 on boss-only → loop skipped, gold block skipped); use `config.mineRadius` for bounds when count > 0; gold count = `spec.goldCarrierMin + floor(rng.next() * (max - min + 1))` (skip RNG draw when min === max), then existing distinct-slot selection. Keep `seedWaveRng` call sites untouched. Delete now-unused `goldCarrierMinWave` gate in this function only (leave config field for other uses if any — grep first; if unused elsewhere, keep field, do not delete config keys in this batch).
- `src/sim/enemies.ts:14-28, 37-57, 122-135, 149-270, 427-451, 525-598` — add `tier: HunterTier` to `Enemy` (default 1 in `createEnemies`); delete `hunterCount`, drive `spawnHunters` from `getWaveSpec(state.wave, config).hunters` in spec order; set `tier`, `coreDestroyed = tier === 1`, `score = base * TIER_SCORE_MULTIPLIER[tier]`; `EnemyKind` becomes an alias of `HunterKind` from `waves.ts` (re-exported, so existing imports keep working). `fireSkirmisherBolt`: Tier 3 → `computeLeadTarget(scratch.tmpVec3, ship.position, ship.velocity, bolt.position, config.enemyBoltSpeed)`, then direction = lead − bolt.position normalized (reuse `tmpVec2`); Tiers 1–2 unchanged. `updateLancer` lock entry: Tier 3 → `computeLeadTarget(enemy.lockedTarget, ship.position, ship.velocity, enemy.position, config.lancerDashSpeed)`; else copy ship position. `checkLaserHunterCollisions` unchanged (Tier-1 pre-destroyed core kills via else-branch).
- Tests: `src/sim/mines.test.ts` — replace `min(4+N,12)` test with table counts (incl. 0 on 4/8/12/16); `src/sim/pickups.test.ts:28-46, 369-409` — gold waves now non-boss only (2,3,5–7,9–11,13–15); `src/sim/enemies.test.ts` — rewrite spawn-count tests to the new table/tiers, `placeEnemy` defaults `tier: 2`, update `resets coreDestroyed` test to wave 5 expecting Tier-1 `coreDestroyed === true`, add Tier-1 one-hit kill, Tier-2/3 two-hit, Tier-3 skirmisher lead vs Tier-2 point aim, Tier-3 lancer lead vs Tier-2 snapshot; `src/sim/game.test.ts:34` — hunters from wave 5.
- Depends on: Batch 1. Parallel with Batch 3 (disjoint files).

### Batch 3 — Boss (sim only, 1 source file) — DEPENDS on Batch 1; parallel with Batch 2
- `src/sim/boss.ts:25-40, 75-80, 134-143, 160-222, 231-356, 364-397, 404-430` — add `behavior: BossBehavior`, `initialMineCount`, `enraged`, `supplyTimer`, `supplyMineIndex` to `Boss`; `bossMineCountForWave` delegates to `getWaveSpec(wave, config).boss?.mineCount ?? 0` (keep signature). `spawnBoss` reads spec: no-op when `spec.boss === null`; set behavior/initial count/supply timer from spec. `launchMine(state, config, spread = 0)`: compute lead via `computeLeadTarget`, normalize direction into `tmpVec2`, rotate by `spread` (Rodrigues around `normalize(cross(dir, (0,1,0)))`, fallback axis `(1,0,0)` when parallel); `advanceScalePhase` on expand completion launches 1 mine (standard/enraged) or 2 mines at `±config.bossTwinSalvoSpread` (twinSalvo/enragedTwinSalvo, guard: second launch only if another orbiting mine remains). `checkLaserBossCollisions`: when a hit starts shrink and behavior includes twin, flip `boss.orbitSpeed` sign (once per hit). `updateBoss` (after growth, `spawnHoldTimer <= 0`): enrage check — if behavior includes enraged, not yet enraged, and `orbiting * 2 < initialMineCount`, multiply `orbitSpeed` by `config.bossEnrageMultiplier` once, set `enraged = true`; supply — decrement `supplyTimer`, on expiry eject if no active supply mine (see below), reset to `config.bossSupplyInterval`. Eject: first inactive `state.mines` slot → `active`, `position = boss.position`, `velocity = boss.velocity`, `radius = config.goldCarrierRadius`, `isGoldCarrier = true`, `spawnAge = 0`, `bobAxis = (0,1,0)`, `bobPhase = 0`; record `supplyMineIndex`. Validity check each tick: if `supplyMineIndex >= 0` but that mine inactive, reset to −1. `deactivateBoss`: also deactivate the supply mine slot. Keep RNG order: `spawnBoss` consumes RNG exactly as before for a given spec (boss placement only).
- Tests: `src/sim/boss.test.ts` — counts 4/6/8/10/12/14/16-cap; wave-4 spawn expects 4 orbiting mines; twin launch (2 launched, angle between velocities ≈ 2×spread, both speed `enemyBoltSpeed`); orbit reversal on hit (sign flip, magnitude preserved); enrage below 50% (×1.6 once, not before); supply ejection at 14 s, max-1, auto-clear on boss death, frozen during `spawnHoldTimer`.
- Depends on: Batch 1. Parallel with Batch 2.

### Batch 4 — Tier-3 rendering (render only, 1 file) — DEPENDS on Batch 2
- `src/render/enemies.ts:101-182, 204-264` — `HunterGroup` gains `eliteCore: THREE.Mesh | null` and `halo: THREE.Mesh | null`, built in both `buildBallGroups` and `buildDiscGroups` (gold `0xffd700` + white `0xffffff` core, e.g. small sphere `radius * 0.25` for ball, dome-size sphere for disc; halo `THREE.RingGeometry(radius * 1.15, radius * 1.35)` in XY plane facing forward, `DoubleSide`, additive-ish transparent gold). `sync`: elite core visible only when `enemy.tier === 3 && !enemy.coreDestroyed`; halo visible when `enemy.tier === 3` (while active). Add one pooled dashed gold `THREE.Line` per lancer slot (`LineDashedMaterial`, `dashSize: 1`, `gapSize: 0.7`, preallocated 2-point `BufferGeometry`); in `sync`, visible only for active Tier-3 lancers with `state === 'lock'`, positions set from interpolated hunter pose to `enemy.lockedTarget`, `computeLineDistances()` after update; hidden otherwise. No changes to Tier 1/2 groups or bolt rendering. No WebGL tests (per AGENTS.md).
- Depends on: Batch 2 (`Enemy.tier`, `lockedTarget` semantics). Independent of Batch 3.

### Batch 5 — Docs (dependent on Batches 2–4)
- `ARCHITECTURE.md:94-235` — replace mine-count/hunter-schedule/boss-count paragraphs with `getWaveSpec` table + formula, 3-tier rules, boss behaviors/supply, `computeLeadTarget` location. `README.md` only if it lists wave/hunter behavior (grep first; otherwise skip).
- Depends on: Batches 2, 3, 4 (describes final behavior).

## Risks / edge cases

- **RNG order**: `spawnWave` gold draw now skipped when min === max (wave 2) and entirely on boss-only waves → hunter/boss layouts for waves 2, 4, 8, 12 change vs. before, but remain deterministic per `seedWaveRng` (seeded by wave only). `#debug=N` equivalence preserved; existing determinism tests in `game.test.ts:422-471` should still pass unchanged.
- **Tier-1 first-hit explosion**: Tier-1 kills go through the existing else-branch, which records a `'hunter'` explosion and scores — no special case needed; verify no test expects a core-explosion event for Tier 1.
- **Boss-only wave clear**: ejected supply mine is a regular mine, so it is cleared by `deactivateBoss` on boss death; if the player kills it first, `supplyMineIndex` self-heals. Wave still cannot clear while boss is active.
- **Twin-salvo when only 1 orbiting mine remains**: second launch is skipped (guard on orbiting-mine existence), never launches an inactive mine.
- **Enrage threshold**: "below 50%" implemented as `orbiting * 2 < initialMineCount` (strictly below), checked once per `updateBoss` tick after growth; sign flips (reversal) compose with the multiplier since both act on `boss.orbitSpeed`.
- **Pool caps**: `enemyPoolSize` 4 exactly fits the richest spec (2+2); `getWaveSpec` truncates defensively. `minePoolSize` 16 fits 12 + 1 supply mine.
- **Score float**: Tier-2 multiplier 1.5 × 300/400 is exact in binary? 450 and 600 are integers produced by `Math.round(base * multiplier)` — use `Math.round` in `spawnHunters` to be safe.

## Validation

After each batch: `npm run typecheck`. After Batches 1–4: `npm test` (full suite; update the stale expectations listed per batch — do not weaken assertions). Final: `npm run typecheck && npm test && npm run build`. Manual smoke (no test): `#debug=4` boss-only + supply mine at ~14 s; `#debug=5` Tier-1 skirmisher dies in one hit; `#debug=13` Tier-3 halo/lock behavior; `#debug=8` twin launch + orbit reversal on hit.
