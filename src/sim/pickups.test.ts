import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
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

  it('waves 2-12 have 1-2 distinct Gold Carriers at goldCarrierRadius', () => {
    for (let wave = 2; wave <= 12; wave++) {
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
    expect(state.overchargeTimer).toBe(DEFAULT_CONFIG.overchargeDuration);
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
    expect(full.score).toBe(DEFAULT_CONFIG.pickupRepairScore);
  });

  it('laser collection awards half score but grants the full effect', () => {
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
    expect(state.overchargeTimer).toBe(DEFAULT_CONFIG.overchargeDuration);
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
    expect(repairState.score).toBe(Math.floor(DEFAULT_CONFIG.pickupRepairScore / 2));
    expect(repairState.hull).toBe(DEFAULT_CONFIG.startHull);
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
    expect(state.overchargeTimer).toBe(DEFAULT_CONFIG.overchargeDuration);
  });
});

describe('resetSim pickups', () => {
  it('clears pods, overcharge, and gold flags', () => {
    const state = createSimState(DEFAULT_CONFIG);
    spawnPickup(state, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'repair');
    state.overchargeTimer = 5;
    state.lastPickupReward = 'repair';
    state.mines[0]!.isGoldCarrier = true;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.pickups.every((p) => !p.active)).toBe(true);
    expect(state.overchargeTimer).toBe(0);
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
