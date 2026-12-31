import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
import { getWaveSpec, TIER_SCORE_MULTIPLIER, type BossBehavior, type HunterSpec } from './waves';

const s = (tier: HunterSpec['tier']): HunterSpec => ({ kind: 'skirmisher', tier });
const l = (tier: HunterSpec['tier']): HunterSpec => ({ kind: 'lancer', tier });

interface ExpectedWave {
  mineCount: number;
  gold: readonly [number, number];
  hunters: readonly HunterSpec[];
  boss: readonly [number, BossBehavior] | null;
}

const WAVES_1_TO_16: readonly ExpectedWave[] = [
  { mineCount: 5, gold: [0, 0], hunters: [], boss: null },
  { mineCount: 6, gold: [1, 1], hunters: [], boss: null },
  { mineCount: 8, gold: [1, 2], hunters: [], boss: null },
  { mineCount: 0, gold: [0, 0], hunters: [], boss: [4, 'standard'] },
  { mineCount: 8, gold: [1, 2], hunters: [s(1)], boss: null },
  { mineCount: 8, gold: [1, 2], hunters: [l(1)], boss: null },
  { mineCount: 8, gold: [1, 2], hunters: [s(1), l(1)], boss: null },
  { mineCount: 0, gold: [0, 0], hunters: [], boss: [6, 'twinSalvo'] },
  { mineCount: 9, gold: [1, 2], hunters: [s(2)], boss: null },
  { mineCount: 9, gold: [1, 2], hunters: [l(2)], boss: null },
  { mineCount: 9, gold: [1, 2], hunters: [s(2), l(2)], boss: null },
  { mineCount: 0, gold: [0, 0], hunters: [], boss: [8, 'enraged'] },
  { mineCount: 10, gold: [1, 2], hunters: [s(3), l(2)], boss: null },
  { mineCount: 10, gold: [1, 2], hunters: [s(2), l(3)], boss: null },
  { mineCount: 10, gold: [1, 2], hunters: [s(3), l(3)], boss: null },
  { mineCount: 0, gold: [0, 0], hunters: [], boss: [10, 'enragedTwinSalvo'] },
];

function expectWave(wave: number, expected: ExpectedWave, config = DEFAULT_CONFIG) {
  const spec = getWaveSpec(wave, config);
  expect(spec.wave).toBe(wave);
  expect(spec.mineCount).toBe(expected.mineCount);
  expect([spec.goldCarrierMin, spec.goldCarrierMax]).toEqual(expected.gold);
  expect(spec.hunters).toEqual(expected.hunters);
  expect(spec.bossOnly).toBe(expected.boss !== null);
  if (expected.boss === null) {
    expect(spec.boss).toBeNull();
  } else {
    expect(spec.boss).toEqual({
      mineCount: expected.boss[0],
      behavior: expected.boss[1],
      supplyInterval: config.bossSupplyInterval,
    });
  }
  return spec;
}

describe('getWaveSpec waves 1-16', () => {
  it.each(WAVES_1_TO_16.map((expected, i) => [i + 1, expected] as const))(
    'wave %i matches the hand-authored table',
    (wave, expected) => {
      expectWave(wave, expected);
    },
  );

  it('bossOnly is true exactly on waves 4, 8, 12, 16', () => {
    for (let wave = 1; wave <= 16; wave++) {
      expect(getWaveSpec(wave).bossOnly).toBe(wave % 4 === 0);
    }
  });
});

describe('getWaveSpec waves 17+', () => {
  it('wave 17: %4===1 cycle, 12 mines, gold 1-2', () => {
    expectWave(17, {
      mineCount: 12,
      gold: [1, 2],
      hunters: [s(3), s(2), l(3), l(2)],
      boss: null,
    });
  });

  it('wave 18: %4===2 cycle, 12 mines, gold 1-2', () => {
    expectWave(18, {
      mineCount: 12,
      gold: [1, 2],
      hunters: [s(2), s(3), l(2), l(3)],
      boss: null,
    });
  });

  it('wave 19: %4===3, all Tier 3', () => {
    expectWave(19, {
      mineCount: 12,
      gold: [1, 2],
      hunters: [s(3), s(3), l(3), l(3)],
      boss: null,
    });
  });

  it('wave 20: boss-only, 12 mines, enragedTwinSalvo', () => {
    expectWave(20, {
      mineCount: 0,
      gold: [0, 0],
      hunters: [],
      boss: [12, 'enragedTwinSalvo'],
    });
  });

  it('wave 24: boss-only, 14 mines', () => {
    expectWave(24, {
      mineCount: 0,
      gold: [0, 0],
      hunters: [],
      boss: [14, 'enragedTwinSalvo'],
    });
  });

  it('wave 28: boss-only, 16 mines', () => {
    expectWave(28, {
      mineCount: 0,
      gold: [0, 0],
      hunters: [],
      boss: [16, 'enragedTwinSalvo'],
    });
  });

  it('wave 100: boss-only, mine count capped at bossMaxMines', () => {
    expectWave(100, {
      mineCount: 0,
      gold: [0, 0],
      hunters: [],
      boss: [DEFAULT_CONFIG.bossMaxMines, 'enragedTwinSalvo'],
    });
  });

  it('non-boss 17+ waves are never bossOnly and boss waves always are', () => {
    for (const wave of [17, 18, 19, 21, 22, 23, 25, 26, 27, 99]) {
      expect(getWaveSpec(wave).bossOnly).toBe(false);
      expect(getWaveSpec(wave).boss).toBeNull();
    }
    for (const wave of [20, 24, 28, 32, 100]) {
      expect(getWaveSpec(wave).bossOnly).toBe(true);
      expect(getWaveSpec(wave).mineCount).toBe(0);
      expect(getWaveSpec(wave).hunters).toEqual([]);
    }
  });
});

describe('getWaveSpec clamps and config', () => {
  it('wave < 1 clamps to 1 and fractional waves floor', () => {
    for (const wave of [0, -1, -100, 0.9]) {
      const spec = getWaveSpec(wave);
      expect(spec.wave).toBe(1);
      expect(spec.mineCount).toBe(5);
      expect(spec.boss).toBeNull();
    }
    expect(getWaveSpec(5.9).wave).toBe(5);
    expect(getWaveSpec(5.9).hunters).toEqual([s(1)]);
  });

  it('clamps mineCount, hunters and boss mineCount to a small custom config', () => {
    const config = {
      ...DEFAULT_CONFIG,
      minePoolSize: 3,
      enemyPoolSize: 1,
      bossMaxMines: 2,
      bossSupplyInterval: 7,
    };

    const wave15 = getWaveSpec(15, config);
    expect(wave15.mineCount).toBe(3);
    expect(wave15.hunters).toEqual([s(3)]);

    const wave17 = getWaveSpec(17, config);
    expect(wave17.mineCount).toBe(3);
    expect(wave17.hunters).toEqual([s(3)]);

    expect(getWaveSpec(16, config).boss).toEqual({
      mineCount: 2,
      behavior: 'enragedTwinSalvo',
      supplyInterval: 7,
    });
    expect(getWaveSpec(20, config).boss?.mineCount).toBe(2);
    expect(getWaveSpec(100, config).boss?.mineCount).toBe(2);
  });

  it('uses DEFAULT_CONFIG when no config is given', () => {
    expect(getWaveSpec(4).boss).toEqual({
      mineCount: 4,
      behavior: 'standard',
      supplyInterval: DEFAULT_CONFIG.bossSupplyInterval,
    });
  });

  it('returns fresh hunter objects on each call', () => {
    const first = getWaveSpec(15);
    const second = getWaveSpec(15);
    expect(first.hunters).toEqual(second.hunters);
    expect(first.hunters[0]).not.toBe(second.hunters[0]);
  });
});

describe('TIER_SCORE_MULTIPLIER', () => {
  it('is 1x, 1.5x and 2x for tiers 1, 2 and 3', () => {
    expect(TIER_SCORE_MULTIPLIER).toEqual({ 1: 1, 2: 1.5, 3: 2 });
  });
});
