import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, overchargeDurationForCount } from './config';
import { createSimState, resetSim, stepSim } from './game';
import { createInputState } from './input';
import { checkLaserMineCollisions, spawnWave } from './mines';
import { checkLaserPodCollisions, collectPickup, spawnPickup, updatePickups } from './pickups';
import { createRng } from './rng';

const dt = DEFAULT_CONFIG.dt;

function goldState(seed = 1) {
  const state = createSimState(DEFAULT_CONFIG);
  state.rng = createRng(seed);
  state.wave = 2;
  spawnWave(state, DEFAULT_CONFIG);
  return state;
}

describe('spawnWave Gold Carriers', () => {
  it('wave 1 has no Gold Carriers', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.rng = createRng(1);
    state.wave = 1;
    spawnWave(state, DEFAULT_CONFIG);
    expect(state.mines.filter((m) => m.active && m.isGoldCarrier)).toHaveLength(0);
  });

  it('non-boss waves 2-15 have 1-2 distinct Gold Carriers at goldCarrierRadius', () => {
    for (const wave of [2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15]) {
      for (let seed = 1; seed <= 3; seed++) {
        const state = createSimState(DEFAULT_CONFIG);
        state.rng = createRng(wave * 100 + seed);
        state.wave = wave;
        spawnWave(state, DEFAULT_CONFIG);
        const gold = state.mines.filter((m) => m.active && m.isGoldCarrier);
        expect(gold.length).toBeGreaterThanOrEqual(1);
        expect(gold.length).toBeLessThanOrEqual(2);
        expect(new Set(gold).size).toBe(gold.length);
        for (const mine of gold) expect(mine.radius).toBe(DEFAULT_CONFIG.goldCarrierRadius);
        for (const mine of state.mines.filter((m) => m.active && !m.isGoldCarrier)) {
          expect(mine.radius).toBe(DEFAULT_CONFIG.mineRadius);
        }
      }
    }
  });

  it('boss-only waves 4, 8 and 12 have no Gold Carriers', () => {
    for (const wave of [4, 8, 12]) {
      const state = createSimState(DEFAULT_CONFIG);
      state.rng = createRng(1);
      state.wave = wave;
      spawnWave(state, DEFAULT_CONFIG);
      expect(state.mines.filter((m) => m.active)).toHaveLength(0);
      expect(state.mines.filter((m) => m.active && m.isGoldCarrier)).toHaveLength(0);
    }
  });
});

describe('Gold Carrier laser kill', () => {
  it('scores goldCarrierScore and drops a pod at the bobbed center', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.rng = { next: () => 0.9 }; // overcharge roll
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.isGoldCarrier = true;
    mine.radius = DEFAULT_CONFIG.goldCarrierRadius;
    mine.spawnAge = Number.POSITIVE_INFINITY;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.velocity = { x: 1, y: 2, z: 3 };
    laser.active = true;
    laser.position = { x: 10, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(state.score).toBe(DEFAULT_CONFIG.goldCarrierScore);
    const pod = state.pickups.find((p) => p.active);
    expect(pod).toBeDefined();
    expect(pod?.reward).toBe('overcharge');
    expect(pod?.position).toEqual({ x: 10, y: 0, z: 0 });
    expect(pod?.velocity).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('repair roll below pickupRepairChance drops a repair pod', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.wave = 6;
    state.rng = { next: () => 0.1 };
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.isGoldCarrier = true;
    mine.radius = DEFAULT_CONFIG.goldCarrierRadius;
    mine.spawnAge = Number.POSITIVE_INFINITY;
    mine.position = { x: 10, y: 0, z: 0 };
    laser.active = true;
    laser.position = { x: 10, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(state.pickups.find((p) => p.active)?.reward).toBe('repair');
  });
});

describe('updatePickups', () => {
  it('expires after pickupLifetime', () => {
    const state = createSimState(DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    pod.age = DEFAULT_CONFIG.pickupLifetime - dt / 2;
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.active).toBe(false);
  });

  it('magnet-pulls within range and collects on contact', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.ship.position = { x: 0, y: 0, z: 28 };
    spawnPickup(state, { x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.pulling).toBe(true);
    expect(pod.velocity.z).toBeGreaterThan(0);
    // Teleport onto the ship: contact collects.
    pod.position = { x: 0, y: 0, z: 28 };
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.active).toBe(false);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 1));
    expect(state.score).toBe(DEFAULT_CONFIG.pickupOverchargeScore);
    expect(state.flags.pickupCollected).toBe('overcharge');
  });

  it('keeps reeling in once tethered, even out of capture range', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.ship.position = { x: 0, y: 0, z: 28 };
    spawnPickup(state, { x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.pulling).toBe(true);
    const tetheredSpeed = pod.velocity.z;
    // Ship leaves capture range (13 u): pod is now 19 u away.
    state.ship.position = { x: 0, y: 0, z: 39 };
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.pulling).toBe(true);
    expect(pod.velocity.z).toBeGreaterThan(tetheredSpeed);
  });

  it('magnet damping bounds pull speed near the terminal velocity', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.ship.position = { x: 0, y: 0, z: 28 };
    spawnPickup(state, { x: 0, y: 0, z: 15.1 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    for (let i = 0; i < 30; i++) updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.active).toBe(true);
    expect(pod.pulling).toBe(true);
    const speed = Math.hypot(pod.velocity.x, pod.velocity.y, pod.velocity.z);
    expect(speed).toBeGreaterThan(0);
    // Terminal speed is accel / damping = 30 / 3.5 ~= 8.6 u/s.
    expect(speed).toBeLessThan(10);
  });

  it('does not magnet-pull or collect while dying', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.dying = true;
    state.ship.position = { x: 0, y: 0, z: 28 };
    spawnPickup(state, { x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: 0 }, 'repair');
    const pod = state.pickups[0];
    if (!pod) return;
    updatePickups(state, dt, DEFAULT_CONFIG);
    expect(pod.active).toBe(true);
    expect(pod.pulling).toBe(false);
  });
});

describe('collectPickup', () => {
  it('repair restores hull, or pays bonus score at full hull', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.hull = 1;
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const pod = state.pickups[0];
    if (!pod) return;
    collectPickup(state, DEFAULT_CONFIG, pod, false);
    expect(state.hull).toBe(2);
    expect(state.score).toBe(0);

    const full = createSimState(DEFAULT_CONFIG);
    spawnPickup(full, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const fullPod = full.pickups[0];
    if (!fullPod) return;
    collectPickup(full, DEFAULT_CONFIG, fullPod, false);
    expect(full.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(full.score).toBe(DEFAULT_CONFIG.pickupRepairScore * 2);
  });

  it('laser collection awards half score and activates base overcharge without incrementing', () => {
    const state = createSimState(DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    const laser = state.lasers[0];
    if (!pod || !laser) return;
    laser.active = true;
    laser.position = { x: 20, y: 0, z: 0 };
    laser.life = 1;
    checkLaserPodCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(pod.active).toBe(false);
    expect(state.score).toBe(Math.floor(DEFAULT_CONFIG.pickupOverchargeScore / 2));
    expect(state.overchargePickups).toBe(0);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 0));
    expect(state.flags.pickupViaLaser).toBe(true);

    const repairState = createSimState(DEFAULT_CONFIG);
    spawnPickup(repairState, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const repairPod = repairState.pickups[0];
    const repairLaser = repairState.lasers[0];
    if (!repairPod || !repairLaser) return;
    repairLaser.active = true;
    repairLaser.position = { x: 20, y: 0, z: 0 };
    repairLaser.life = 1;
    checkLaserPodCollisions(repairState, DEFAULT_CONFIG);
    expect(repairState.score).toBe(Math.floor((DEFAULT_CONFIG.pickupRepairScore * 2) / 2));
    expect(repairState.hull).toBe(DEFAULT_CONFIG.startHull);
  });

  it('laser collection after a tether pickup refreshes the current total without increasing it', () => {
    const state = createSimState(DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const tetherPod = state.pickups[0];
    if (!tetherPod) return;
    collectPickup(state, DEFAULT_CONFIG, tetherPod, false);
    expect(state.overchargePickups).toBe(1);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 1));
    const scoreBefore = state.score;

    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const laserPod = state.pickups[0];
    if (!laserPod) return;
    collectPickup(state, DEFAULT_CONFIG, laserPod, true);
    expect(state.overchargePickups).toBe(1);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 1));
    expect(state.score - scoreBefore).toBe(Math.floor(DEFAULT_CONFIG.pickupOverchargeScore / 2));
  });

  it('laser collection refreshes an elapsed timer to the current total', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargePickups = 2;
    state.overchargeTimer = 1;
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    collectPickup(state, DEFAULT_CONFIG, pod, true);
    expect(state.overchargePickups).toBe(2);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 2));
  });

  it('repeated laser collections from count 0 each grant only the base duration', () => {
    const state = createSimState(DEFAULT_CONFIG);
    for (let i = 0; i < 2; i++) {
      spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
      const pod = state.pickups[0];
      if (!pod) return;
      collectPickup(state, DEFAULT_CONFIG, pod, true);
      expect(state.overchargePickups).toBe(0);
      expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 0));
    }
  });

  it('spawnPickup overwrites the oldest pod when the pool is full', () => {
    const state = createSimState(DEFAULT_CONFIG);
    for (let i = 0; i < DEFAULT_CONFIG.pickupPoolSize; i++) {
      spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
      state.pickups[i]!.age = i;
    }
    const spawned = spawnPickup(state, { x: 30, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 'repair');
    expect(spawned).toBe(state.pickups[DEFAULT_CONFIG.pickupPoolSize - 1]);
    expect(spawned?.reward).toBe('repair');
    expect(spawned?.age).toBe(0);
    expect(state.pickups.filter((p) => p.active)).toHaveLength(DEFAULT_CONFIG.pickupPoolSize);
  });

  it('re-collecting overcharge refreshes the timer', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = 1;
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    collectPickup(state, DEFAULT_CONFIG, pod, false);
    expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, 1));
  });

  it('stacks overcharge duration by 5s per pickup, capped at 60s', () => {
    const state = createSimState(DEFAULT_CONFIG);
    for (let count = 1; count <= 11; count++) {
      if (count === 2) state.overchargeTimer = 1; // partially elapsed: refresh, not add
      spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
      const pod = state.pickups[0];
      if (!pod) return;
      collectPickup(state, DEFAULT_CONFIG, pod, false);
      expect(state.overchargePickups).toBe(count);
      expect(state.overchargeTimer).toBe(overchargeDurationForCount(DEFAULT_CONFIG, count));
    }
    expect(state.overchargeTimer).toBe(DEFAULT_CONFIG.overchargeMaxDuration);
  });

  it('overcharge level persists across waves and resets only on resetSim', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const pod = state.pickups[0];
    if (!pod) return;
    collectPickup(state, DEFAULT_CONFIG, pod, false);
    expect(state.overchargePickups).toBe(1);
    expect(state.overchargeTimer).toBe(20);
    for (const mine of state.mines) mine.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(2);
    expect(state.overchargePickups).toBe(1);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const nextPod = state.pickups[0];
    if (!nextPod) return;
    collectPickup(state, DEFAULT_CONFIG, nextPod, false);
    expect(state.overchargePickups).toBe(2);
    expect(state.overchargeTimer).toBe(25);
    resetSim(state, DEFAULT_CONFIG);
    expect(state.overchargePickups).toBe(0);
    expect(state.overchargeTimer).toBe(0);
  });

  it('full-hull repair sets the bonus flag and doubles points; other collections clear it', () => {
    const contact = createSimState(DEFAULT_CONFIG);
    spawnPickup(contact, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const contactPod = contact.pickups[0];
    if (!contactPod) return;
    collectPickup(contact, DEFAULT_CONFIG, contactPod, false);
    expect(contact.lastPickupFullHullBonus).toBe(true);
    expect(contact.score).toBe(1000);

    const laserState = createSimState(DEFAULT_CONFIG);
    spawnPickup(laserState, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const laserPod = laserState.pickups[0];
    const laser = laserState.lasers[0];
    if (!laserPod || !laser) return;
    laser.active = true;
    laser.position = { x: 20, y: 0, z: 0 };
    laser.life = 1;
    checkLaserPodCollisions(laserState, DEFAULT_CONFIG);
    expect(laserState.lastPickupFullHullBonus).toBe(true);
    expect(laserState.score).toBe(500);

    // Stale bonus must not survive a damaged-hull repair or an overcharge.
    contact.hull = 1;
    spawnPickup(contact, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    const damagedPod = contact.pickups[0];
    if (!damagedPod) return;
    collectPickup(contact, DEFAULT_CONFIG, damagedPod, false);
    expect(contact.lastPickupFullHullBonus).toBe(false);
    expect(contact.hull).toBe(2);

    contact.lastPickupFullHullBonus = true;
    spawnPickup(contact, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'overcharge');
    const overchargePod = contact.pickups[0];
    if (!overchargePod) return;
    collectPickup(contact, DEFAULT_CONFIG, overchargePod, false);
    expect(contact.lastPickupFullHullBonus).toBe(false);
  });
});

describe('overchargeDurationForCount', () => {
  it('is base + increment per count, capped at the maximum', () => {
    expect(overchargeDurationForCount(DEFAULT_CONFIG, 0)).toBe(15);
    expect(overchargeDurationForCount(DEFAULT_CONFIG, 1)).toBe(20);
    expect(overchargeDurationForCount(DEFAULT_CONFIG, 2)).toBe(25);
    expect(overchargeDurationForCount(DEFAULT_CONFIG, 9)).toBe(60);
    expect(overchargeDurationForCount(DEFAULT_CONFIG, 10)).toBe(60);
  });
});

describe('Gold Carrier drop wave gate', () => {
  function dropReward(wave: number, roll: number): { reward: string | undefined; rngCalls: number } {
    const state = createSimState(DEFAULT_CONFIG);
    state.wave = wave;
    let rngCalls = 0;
    state.rng = {
      next: () => {
        rngCalls++;
        return roll;
      },
    };
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return { reward: undefined, rngCalls };
    mine.active = true;
    mine.isGoldCarrier = true;
    mine.radius = DEFAULT_CONFIG.goldCarrierRadius;
    mine.spawnAge = Number.POSITIVE_INFINITY;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.velocity = { x: 1, y: 2, z: 3 };
    laser.active = true;
    laser.position = { x: 10, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    return { reward: state.pickups.find((p) => p.active)?.reward, rngCalls };
  }

  it('waves 2-5 always drop overcharge and consume no RNG roll', () => {
    for (const wave of [2, 3, 4, 5]) {
      const { reward, rngCalls } = dropReward(wave, 0.1);
      expect(reward).toBe('overcharge');
      expect(rngCalls).toBe(0);
    }
  });

  it('wave 6 drops repair below pickupRepairChance', () => {
    expect(dropReward(6, 0.1).reward).toBe('repair');
    expect(dropReward(6, 0.24).reward).toBe('repair');
  });

  it('wave 6 drops overcharge at or above pickupRepairChance (strict <)', () => {
    expect(dropReward(6, 0.25).reward).toBe('overcharge');
    expect(dropReward(6, 0.9).reward).toBe('overcharge');
  });
});

describe('resetSim pickups', () => {
  it('clears pods, overcharge, and gold flags', () => {
    const state = createSimState(DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    state.overchargeTimer = 5;
    state.overchargePickups = 3;
    state.lastPickupReward = 'repair';
    state.lastPickupFullHullBonus = true;
    state.mines[0]!.isGoldCarrier = true;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.pickups.every((p) => !p.active)).toBe(true);
    expect(state.overchargeTimer).toBe(0);
    expect(state.overchargePickups).toBe(0);
    expect(state.lastPickupFullHullBonus).toBe(false);
    expect(state.lastPickupReward).toBeNull();
    expect(state.mines.every((m) => !m.isGoldCarrier)).toBe(true);
  });

  it('stepSim decrements overchargeTimer', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = 2;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.overchargeTimer).toBeCloseTo(2 - dt);
  });
});
