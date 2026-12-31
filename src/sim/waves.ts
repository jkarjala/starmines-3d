import { DEFAULT_CONFIG, type SimConfig } from './config';

export type HunterKind = 'skirmisher' | 'lancer';
export type HunterTier = 1 | 2 | 3;
export type BossBehavior = 'standard' | 'twinSalvo' | 'enraged' | 'enragedTwinSalvo';

export interface HunterSpec {
  kind: HunterKind;
  tier: HunterTier;
}

export interface BossSpec {
  mineCount: number;
  behavior: BossBehavior;
  supplyInterval: number;
}

export interface WaveSpec {
  wave: number;
  mineCount: number;
  goldCarrierMin: number;
  goldCarrierMax: number;
  hunters: readonly HunterSpec[];
  boss: BossSpec | null;
  bossOnly: boolean;
}

export const TIER_SCORE_MULTIPLIER: Record<HunterTier, number> = {
  1: 1,
  2: 1.5,
  3: 2,
};

interface WaveEntry {
  mineCount: number;
  goldCarrierMin: number;
  goldCarrierMax: number;
  hunters: readonly HunterSpec[];
  boss: { mineCount: number; behavior: BossBehavior } | null;
}

const skirmisher = (tier: HunterTier): HunterSpec => ({ kind: 'skirmisher', tier });
const lancer = (tier: HunterTier): HunterSpec => ({ kind: 'lancer', tier });

// Hand-authored waves 1-16. Hunters are listed in pool order:
// skirmishers first, then lancers.
const WAVE_TABLE: readonly WaveEntry[] = [
  { mineCount: 5, goldCarrierMin: 0, goldCarrierMax: 0, hunters: [], boss: null },
  { mineCount: 6, goldCarrierMin: 1, goldCarrierMax: 1, hunters: [], boss: null },
  { mineCount: 8, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [], boss: null },
  { mineCount: 0, goldCarrierMin: 0, goldCarrierMax: 0, hunters: [], boss: { mineCount: 4, behavior: 'standard' } },
  { mineCount: 8, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(1)], boss: null },
  { mineCount: 8, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [lancer(1)], boss: null },
  { mineCount: 8, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(1), lancer(1)], boss: null },
  { mineCount: 0, goldCarrierMin: 0, goldCarrierMax: 0, hunters: [], boss: { mineCount: 6, behavior: 'twinSalvo' } },
  { mineCount: 9, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(2)], boss: null },
  { mineCount: 9, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [lancer(2)], boss: null },
  { mineCount: 9, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(2), lancer(2)], boss: null },
  { mineCount: 0, goldCarrierMin: 0, goldCarrierMax: 0, hunters: [], boss: { mineCount: 8, behavior: 'enraged' } },
  { mineCount: 10, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(3), lancer(2)], boss: null },
  { mineCount: 10, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(2), lancer(3)], boss: null },
  { mineCount: 10, goldCarrierMin: 1, goldCarrierMax: 2, hunters: [skirmisher(3), lancer(3)], boss: null },
  { mineCount: 0, goldCarrierMin: 0, goldCarrierMax: 0, hunters: [], boss: { mineCount: 10, behavior: 'enragedTwinSalvo' } },
];

function entryForWave(wave: number): WaveEntry {
  if (wave <= 16) {
    return WAVE_TABLE[wave - 1];
  }
  if (wave % 4 === 0) {
    return {
      mineCount: 0,
      goldCarrierMin: 0,
      goldCarrierMax: 0,
      hunters: [],
      boss: {
        mineCount: 10 + 2 * ((wave - 16) / 4),
        behavior: 'enragedTwinSalvo',
      },
    };
  }
  let hunters: readonly HunterSpec[];
  switch (wave % 4) {
    case 1:
      hunters = [skirmisher(3), skirmisher(2), lancer(3), lancer(2)];
      break;
    case 2:
      hunters = [skirmisher(2), skirmisher(3), lancer(2), lancer(3)];
      break;
    default: // wave % 4 === 3: all Tier 3
      hunters = [skirmisher(3), skirmisher(3), lancer(3), lancer(3)];
      break;
  }
  return {
    mineCount: 12,
    goldCarrierMin: 1,
    goldCarrierMax: 2,
    hunters,
    boss: null,
  };
}

export function getWaveSpec(wave: number, config: SimConfig = DEFAULT_CONFIG): WaveSpec {
  const clampedWave = Math.max(1, Math.floor(wave));
  const entry = entryForWave(clampedWave);
  return {
    wave: clampedWave,
    mineCount: Math.min(entry.mineCount, config.minePoolSize),
    goldCarrierMin: entry.goldCarrierMin,
    goldCarrierMax: entry.goldCarrierMax,
    hunters: entry.hunters
      .slice(0, config.enemyPoolSize)
      .map((hunter) => ({ kind: hunter.kind, tier: hunter.tier })),
    boss: entry.boss
      ? {
          mineCount: Math.min(entry.boss.mineCount, config.bossMaxMines),
          behavior: entry.boss.behavior,
          supplyInterval: config.bossSupplyInterval,
        }
      : null,
    bossOnly: entry.boss !== null,
  };
}
