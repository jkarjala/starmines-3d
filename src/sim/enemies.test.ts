import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
import {
  checkEnemyBoltMineCollisions,
  checkEnemyBoltShipCollisions,
  checkHunterMineCollisions,
  checkLaserBoltCollisions,
  checkLaserHunterCollisions,
  checkShipHunterCollisions,
  enemyCurrentRadius,
  hasLineOfSight,
  spawnHunters,
  updateEnemies,
} from './enemies';
import type { Enemy } from './enemies';
import { createSimState } from './game';
import type { SimState } from './game';
import { seedWaveRng, spawnWave } from './mines';

const dt = DEFAULT_CONFIG.dt;

function freshState(wave: number): SimState {
  const state = createSimState(DEFAULT_CONFIG);
  state.wave = wave;
  return state;
}

function activeEnemies(state: SimState): Enemy[] {
  return state.enemies.filter((e) => e.active);
}

function placeEnemy(state: SimState, index: number, kind: Enemy['kind'], x: number, y: number, z: number): Enemy {
  const enemy = state.enemies[index]!;
  enemy.active = true;
  enemy.kind = kind;
  enemy.position = { x, y, z };
  enemy.velocity = { x: 0, y: 0, z: 0 };
  enemy.orientation = { x: 0, y: 0, z: 0, w: 1 };
  enemy.state = kind === 'skirmisher' ? 'orbit' : 'drift';
  enemy.timer = 0;
  enemy.cooldownTimer = 0;
  enemy.radius = kind === 'skirmisher' ? DEFAULT_CONFIG.skirmisherRadius : DEFAULT_CONFIG.lancerRadius;
  enemy.spawnAge = Number.POSITIVE_INFINITY; // fully grown: pool slots may retain 0 from a prior spawnHunters
  enemy.score = kind === 'skirmisher' ? DEFAULT_CONFIG.skirmisherScore : DEFAULT_CONFIG.lancerScore;
  enemy.coreDestroyed = false;
  return enemy;
}

describe('spawnHunters', () => {
  it('spawns no hunters before wave 4', () => {
    const state = freshState(3);
    spawnHunters(state, DEFAULT_CONFIG);
    expect(activeEnemies(state)).toHaveLength(0);
  });

  it('spawns one magenta lancer alone on waves 4-7', () => {
    for (const wave of [4, 5, 7]) {
      const state = freshState(wave);
      spawnHunters(state, DEFAULT_CONFIG);
      const active = activeEnemies(state);
      expect(active).toHaveLength(1);
      expect(active[0]!.kind).toBe('lancer');
      expect(active[0]!.radius).toBe(DEFAULT_CONFIG.lancerRadius);
      expect(active[0]!.score).toBe(DEFAULT_CONFIG.lancerScore);
    }
  });

  it('spawns one orange skirmisher alone on waves 8-11', () => {
    for (const wave of [8, 9, 11]) {
      const state = freshState(wave);
      spawnHunters(state, DEFAULT_CONFIG);
      const active = activeEnemies(state);
      expect(active).toHaveLength(1);
      expect(active[0]!.kind).toBe('skirmisher');
      expect(active[0]!.radius).toBe(DEFAULT_CONFIG.skirmisherRadius);
      expect(active[0]!.score).toBe(DEFAULT_CONFIG.skirmisherScore);
    }
  });

  it('spawns one of each on waves 12-15 and two of each from wave 16', () => {
    for (const wave of [12, 13, 15]) {
      const state = freshState(wave);
      spawnHunters(state, DEFAULT_CONFIG);
      expect(activeEnemies(state).map((e) => e.kind)).toEqual(['skirmisher', 'lancer']);
    }
    for (const wave of [16, 20]) {
      const state = freshState(wave);
      spawnHunters(state, DEFAULT_CONFIG);
      const active = activeEnemies(state);
      expect(active.map((e) => e.kind)).toEqual(['skirmisher', 'skirmisher', 'lancer', 'lancer']);
      expect(active[0]!.radius).toBe(DEFAULT_CONFIG.skirmisherRadius);
      expect(active[0]!.score).toBe(DEFAULT_CONFIG.skirmisherScore);
      expect(active[2]!.radius).toBe(DEFAULT_CONFIG.lancerRadius);
      expect(active[2]!.score).toBe(DEFAULT_CONFIG.lancerScore);
    }
  });

  it('deactivates all enemies and bolts on respawn', () => {
    const state = freshState(16);
    spawnHunters(state, DEFAULT_CONFIG);
    state.enemyBolts[0]!.active = true;
    state.enemyBolts[0]!.life = 1;
    state.wave = 1;
    spawnHunters(state, DEFAULT_CONFIG);
    expect(activeEnemies(state)).toHaveLength(0);
    expect(state.enemyBolts.every((b) => !b.active && b.life === 0)).toBe(true);
  });

  it('resets coreDestroyed on respawn', () => {
    const state = freshState(4);
    spawnHunters(state, DEFAULT_CONFIG);
    const enemy = activeEnemies(state)[0]!;
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { ...enemy.position };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(enemy.coreDestroyed).toBe(true);
    expect(enemy.active).toBe(true);
    spawnHunters(state, DEFAULT_CONFIG);
    for (const respawned of activeEnemies(state)) {
      expect(respawned.coreDestroyed).toBe(false);
    }
  });

  it('is deterministic for a given wave seed', () => {
    const a = freshState(8);
    const b = freshState(8);
    for (const state of [a, b]) {
      seedWaveRng(state, DEFAULT_CONFIG);
      spawnWave(state, DEFAULT_CONFIG);
      spawnHunters(state, DEFAULT_CONFIG);
    }
    expect(a.enemies.map((e) => e.position)).toEqual(b.enemies.map((e) => e.position));
    expect(a.enemies.map((e) => e.velocity)).toEqual(b.enemies.map((e) => e.velocity));
  });

  it('places hunters inside the outer box, outside the core, away from spawn', () => {
    const state = freshState(16);
    seedWaveRng(state, DEFAULT_CONFIG);
    spawnWave(state, DEFAULT_CONFIG);
    spawnHunters(state, DEFAULT_CONFIG);
    const { outerHalf, coreHalf } = DEFAULT_CONFIG.arena;
    for (const enemy of activeEnemies(state)) {
      expect(Math.abs(enemy.position.x)).toBeLessThanOrEqual(outerHalf.x - enemy.radius - 1 + 1e-9);
      expect(Math.abs(enemy.position.y)).toBeLessThanOrEqual(outerHalf.y - enemy.radius - 1 + 1e-9);
      expect(Math.abs(enemy.position.z)).toBeLessThanOrEqual(outerHalf.z - enemy.radius - 1 + 1e-9);
      const insideCore = Math.abs(enemy.position.x) <= coreHalf.x + enemy.radius + 2 &&
        Math.abs(enemy.position.y) <= coreHalf.y + enemy.radius + 2 &&
        Math.abs(enemy.position.z) <= coreHalf.z + enemy.radius + 2;
      expect(insideCore).toBe(false);
      const dx = enemy.position.x - DEFAULT_CONFIG.spawnPosition.x;
      const dy = enemy.position.y - DEFAULT_CONFIG.spawnPosition.y;
      const dz = enemy.position.z - DEFAULT_CONFIG.spawnPosition.z;
      expect(Math.hypot(dx, dy, dz)).toBeGreaterThanOrEqual(15 - 1e-9);
    }
  });

  it('spawns on the far side of the core with blocked line-of-sight to spawn', () => {
    for (const wave of [4, 8, 16]) {
      const state = freshState(wave);
      seedWaveRng(state, DEFAULT_CONFIG);
      spawnWave(state, DEFAULT_CONFIG);
      spawnHunters(state, DEFAULT_CONFIG);
      const { spawnPosition, arena } = DEFAULT_CONFIG;
      for (const enemy of activeEnemies(state)) {
        const dot = enemy.position.x * spawnPosition.x +
          enemy.position.y * spawnPosition.y +
          enemy.position.z * spawnPosition.z;
        expect(dot).toBeLessThan(0);
        expect(hasLineOfSight(enemy.position, spawnPosition, arena.coreHalf)).toBe(false);
      }
    }
  });

  it('falls back to a far-side, core-blocked point when sampling fails', () => {
    const state = freshState(16);
    // Constant 0.5 samples the core center, which is always rejected.
    state.rng = { next: () => 0.5 };
    spawnHunters(state, DEFAULT_CONFIG);
    const { spawnPosition, arena } = DEFAULT_CONFIG;
    for (const enemy of activeEnemies(state)) {
      const dot = enemy.position.x * spawnPosition.x +
        enemy.position.y * spawnPosition.y +
        enemy.position.z * spawnPosition.z;
      expect(dot).toBeLessThan(0);
      expect(hasLineOfSight(enemy.position, spawnPosition, arena.coreHalf)).toBe(false);
    }
  });

  it('starts hunters on the spawn grace cooldown', () => {
    const state = freshState(4);
    spawnHunters(state, DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.hunterSpawnGrace).toBe(2.5);
    for (const enemy of activeEnemies(state)) {
      expect(enemy.cooldownTimer).toBe(DEFAULT_CONFIG.hunterSpawnGrace);
    }
  });
});

describe('hunter spawn growth', () => {
  it('spawns hunters at spawnAge 0 with the mine grow start radius', () => {
    const state = freshState(4);
    spawnHunters(state, DEFAULT_CONFIG);
    const enemy = activeEnemies(state)[0]!;
    expect(enemy.spawnAge).toBe(0);
    expect(enemy.radius).toBe(DEFAULT_CONFIG.lancerRadius);
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.mineGrowStartRadius);
  });

  it('enemyCurrentRadius interpolates linearly and returns full size once grown', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'lancer', 0, 0, 20);
    enemy.spawnAge = 0;
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.mineGrowStartRadius);
    enemy.spawnAge = DEFAULT_CONFIG.mineGrowDuration / 2;
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBeCloseTo(
      DEFAULT_CONFIG.mineGrowStartRadius + (DEFAULT_CONFIG.lancerRadius - DEFAULT_CONFIG.mineGrowStartRadius) / 2,
    );
    enemy.spawnAge = DEFAULT_CONFIG.mineGrowDuration;
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.lancerRadius);
    enemy.spawnAge = Number.POSITIVE_INFINITY;
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.lancerRadius);
  });

  it('stays anchored and grows linearly over 30 ticks, full size after 60', () => {
    const state = freshState(4);
    spawnHunters(state, DEFAULT_CONFIG);
    const enemy = activeEnemies(state)[0]!;
    const position = { ...enemy.position };
    const velocity = { ...enemy.velocity };
    const stateKind = enemy.state;
    const cooldownTimer = enemy.cooldownTimer;
    for (let i = 0; i < 30; i++) updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.spawnAge).toBeCloseTo(0.5);
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBeCloseTo(0.9); // 0.1 + (1.7 - 0.1) * 0.5
    expect(enemy.position).toEqual(position);
    expect(enemy.velocity).toEqual(velocity);
    expect(enemy.state).toBe(stateKind);
    expect(enemy.cooldownTimer).toBe(cooldownTimer);
    expect(state.enemyBolts.every((b) => !b.active)).toBe(true);
    expect(state.flags.enemyBoltFired).toBe(false);
    for (let i = 0; i < 30; i++) updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.spawnAge).toBeGreaterThanOrEqual(DEFAULT_CONFIG.mineGrowDuration);
    expect(enemyCurrentRadius(enemy, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.lancerRadius);
  });

  it('resumes behaviour on the crossing tick', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    enemy.velocity = { x: 0, y: 0, z: 14 };
    enemy.spawnAge = DEFAULT_CONFIG.mineGrowDuration - dt;
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.spawnAge).toBeGreaterThanOrEqual(DEFAULT_CONFIG.mineGrowDuration);
    // updateSkirmisher ran this tick: in range with clear LOS, so it charges.
    expect(enemy.state).toBe('charge');
  });

  it('freezes spawnAge while spawnHoldTimer > 0', () => {
    const state = freshState(4);
    spawnHunters(state, DEFAULT_CONFIG);
    const enemy = activeEnemies(state)[0]!;
    const position = { ...enemy.position };
    state.spawnHoldTimer = 1;
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.spawnAge).toBe(0);
    expect(enemy.position).toEqual(position);
  });
});

describe('hasLineOfSight', () => {
  const core = DEFAULT_CONFIG.arena.coreHalf;

  it('clear when the segment misses the core', () => {
    expect(hasLineOfSight({ x: 20, y: 0, z: 20 }, { x: 20, y: 0, z: -20 }, core)).toBe(true);
    expect(hasLineOfSight({ x: 0, y: 20, z: 28 }, { x: 0, y: 20, z: -28 }, core)).toBe(true);
  });

  it('blocked when the segment passes through the core', () => {
    expect(hasLineOfSight({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -28 }, core)).toBe(false);
    expect(hasLineOfSight({ x: 20, y: 0, z: 0 }, { x: -20, y: 0, z: 0 }, core)).toBe(false);
  });

  it('blocked when an endpoint is inside the core', () => {
    expect(hasLineOfSight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 28 }, core)).toBe(false);
    expect(hasLineOfSight({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: 5 }, core)).toBe(false);
  });
});

describe('updateEnemies', () => {
  it('freezes hunters and bolts while spawnHoldTimer > 0', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    enemy.velocity = { x: 0, y: 0, z: 14 };
    state.spawnHoldTimer = 1;
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.position).toEqual({ x: 0, y: 0, z: 20 });
    expect(enemy.state).toBe('orbit');
  });

  it('skirmisher charges in range with clear LOS, then fires a bolt', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    enemy.velocity = { x: 0, y: 0, z: 14 };
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.state).toBe('charge');
    expect(enemy.velocity).toEqual({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < Math.ceil(DEFAULT_CONFIG.skirmisherChargeDuration / dt) + 1; i++) {
      updateEnemies(state, dt, DEFAULT_CONFIG);
    }
    expect(enemy.state).toBe('orbit');
    expect(enemy.cooldownTimer).toBeCloseTo(DEFAULT_CONFIG.skirmisherCooldown);
    expect(state.flags.enemyBoltFired).toBe(true);
    expect(state.enemyBolts.some((b) => b.active)).toBe(true);
  });

  it('skirmisher does not charge through the core', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, -20);
    enemy.velocity = { x: 0, y: 0, z: 14 };
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.state).toBe('orbit');
  });

  it('lancer locks onto the ship, then dashes at dash speed', () => {
    const state = freshState(8);
    const enemy = placeEnemy(state, 0, 'lancer', 0, 0, 20);
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(enemy.state).toBe('lock');
    expect(enemy.lockedTarget).toEqual({ x: 0, y: 0, z: 28 });
    expect(enemy.velocity).toEqual({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < Math.ceil(DEFAULT_CONFIG.lancerLockDuration / dt) + 1; i++) {
      updateEnemies(state, dt, DEFAULT_CONFIG);
    }
    expect(enemy.state).toBe('dash');
    expect(Math.hypot(enemy.velocity.x, enemy.velocity.y, enemy.velocity.z)).toBeCloseTo(DEFAULT_CONFIG.lancerDashSpeed);
  });

  it('enemy bolts move and expire', () => {
    const state = freshState(4);
    const bolt = state.enemyBolts[0]!;
    bolt.active = true;
    bolt.position = { x: 0, y: 0, z: 20 };
    bolt.velocity = { x: 0, y: 0, z: 60 };
    bolt.life = dt / 2;
    updateEnemies(state, dt, DEFAULT_CONFIG);
    expect(bolt.active).toBe(false);
    expect(bolt.life).toBe(0);
  });
});

describe('hunter collisions', () => {
  it('first laser hit destroys a skirmisher core without scoring; second hit kills and scores', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { x: 0, y: 0, z: 20 };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(enemy.active).toBe(true);
    expect(enemy.coreDestroyed).toBe(true);
    expect(state.score).toBe(0);
    expect(state.explosions.filter((e) => e.active && e.kind === 'hunter')).toHaveLength(1);

    const secondLaser = state.lasers[1]!;
    secondLaser.active = true;
    secondLaser.position = { x: 0, y: 0, z: 20 };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(secondLaser.active).toBe(false);
    expect(enemy.active).toBe(false);
    expect(state.score).toBe(DEFAULT_CONFIG.skirmisherScore);
    expect(state.explosions.filter((e) => e.active && e.kind === 'hunter')).toHaveLength(2);
  });

  it('first laser hit destroys a lancer core without scoring; second hit kills and scores', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'lancer', 0, 0, 20);
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { x: 0, y: 0, z: 20 };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(enemy.active).toBe(true);
    expect(enemy.coreDestroyed).toBe(true);
    expect(state.score).toBe(0);
    expect(state.explosions.filter((e) => e.active && e.kind === 'hunter')).toHaveLength(1);

    const secondLaser = state.lasers[1]!;
    secondLaser.active = true;
    secondLaser.position = { x: 0, y: 0, z: 20 };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(secondLaser.active).toBe(false);
    expect(enemy.active).toBe(false);
    expect(state.score).toBe(DEFAULT_CONFIG.lancerScore);
    expect(state.explosions.filter((e) => e.active && e.kind === 'hunter')).toHaveLength(2);
  });

  it('first hit while growing destroys the core and leaves the hunter active', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    enemy.spawnAge = 0; // current radius 0.1
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { x: 0, y: 0, z: 20 };
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(enemy.active).toBe(true);
    expect(enemy.coreDestroyed).toBe(true);
    expect(state.score).toBe(0);
  });

  it('damaged hunter still damages and deactivates on ship contact', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', state.ship.position.x, state.ship.position.y, state.ship.position.z);
    enemy.coreDestroyed = true;
    checkShipHunterCollisions(state, DEFAULT_CONFIG);
    expect(enemy.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
    expect(state.dying).toBe(true);
  });

  it('laser misses a growing hunter inside the full radius but outside the current radius', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    enemy.spawnAge = 0; // current radius 0.1, full radius 1.4
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { x: 1, y: 0, z: 20 }; // 1 u away: inside full, outside growing
    checkLaserHunterCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(true);
    expect(enemy.active).toBe(true);
    expect(state.score).toBe(0);
  });

  it('growing hunter near the ship does not damage it', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', state.ship.position.x + 1.5, state.ship.position.y, state.ship.position.z);
    enemy.spawnAge = 0; // hit radius 1.2 + 0.1 = 1.3 < 1.5, though full radius would reach
    checkShipHunterCollisions(state, DEFAULT_CONFIG);
    expect(enemy.active).toBe(true);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(state.dying).toBe(false);
  });

  it('laser destroys an enemy bolt without scoring', () => {
    const state = freshState(4);
    const bolt = state.enemyBolts[0]!;
    bolt.active = true;
    bolt.position = { x: 0, y: 0, z: 20 };
    const laser = state.lasers[0]!;
    laser.active = true;
    laser.position = { x: 0, y: 0, z: 20 };
    checkLaserBoltCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(bolt.active).toBe(false);
    expect(state.score).toBe(0);
  });

  it('enemy bolt damages the ship; god mode only deactivates the bolt', () => {
    const state = freshState(4);
    const bolt = state.enemyBolts[0]!;
    bolt.active = true;
    bolt.position = { ...state.ship.position };
    checkEnemyBoltShipCollisions(state, DEFAULT_CONFIG);
    expect(bolt.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
    expect(state.dying).toBe(true);

    const godState = freshState(4);
    const godBolt = godState.enemyBolts[0]!;
    godBolt.active = true;
    godBolt.position = { ...godState.ship.position };
    checkEnemyBoltShipCollisions(godState, DEFAULT_CONFIG, true);
    expect(godBolt.active).toBe(false);
    expect(godState.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(godState.dying).toBe(false);
  });

  it('ship-hunter contact deactivates the hunter and damages the ship', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', state.ship.position.x, state.ship.position.y, state.ship.position.z);
    checkShipHunterCollisions(state, DEFAULT_CONFIG);
    expect(enemy.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
  });

  it('hunter destroys a mine and survives', () => {
    const state = freshState(4);
    const enemy = placeEnemy(state, 0, 'skirmisher', 0, 0, 20);
    const mine = state.mines[0]!;
    mine.active = true;
    mine.position = { x: 0, y: 0, z: 20 };
    mine.bobPhase = 0;
    mine.bobAxis = { x: 0, y: 1, z: 0 };
    mine.spawnAge = Number.POSITIVE_INFINITY;
    checkHunterMineCollisions(state, DEFAULT_CONFIG);
    expect(mine.active).toBe(false);
    expect(enemy.active).toBe(true);
  });

  it('enemy bolt destroys a mine and is spent', () => {
    const state = freshState(4);
    const bolt = state.enemyBolts[0]!;
    bolt.active = true;
    bolt.position = { x: 0, y: 0, z: 20 };
    const mine = state.mines[0]!;
    mine.active = true;
    mine.position = { x: 0, y: 0, z: 20 };
    mine.bobPhase = 0;
    mine.bobAxis = { x: 0, y: 1, z: 0 };
    mine.spawnAge = Number.POSITIVE_INFINITY;
    checkEnemyBoltMineCollisions(state, DEFAULT_CONFIG);
    expect(bolt.active).toBe(false);
    expect(mine.active).toBe(false);
  });
});
