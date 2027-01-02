import { describe, expect, it } from 'vitest';
import {
  bossCurrentRadius,
  bossCurrentScale,
  bossMineCountForWave,
  bossMineCurrentOrbitRadius,
  bossMineCurrentRadius,
  checkLaserBossCollisions,
  checkLaserLaunchedMineCollisions,
  checkLaunchedMineShipCollisions,
  spawnBoss,
  updateBoss,
} from './boss';
import type { BossMine } from './boss';
import { DEFAULT_CONFIG } from './config';
import { createSimState, stepSim } from './game';
import type { SimState } from './game';
import { createInputState } from './input';
import { spawnHunters } from './enemies';
import { seedWaveRng, spawnWave } from './mines';
import type { Laser } from './lasers';
import { computeLeadTarget } from './vec3';
import type { Vec3 } from './vec3';

const dt = DEFAULT_CONFIG.dt;

function freshState(wave: number): SimState {
  const state = createSimState(DEFAULT_CONFIG);
  state.wave = wave;
  return state;
}

// Mirror resetSim's spawn order so RNG consumption matches real play.
function spawnWaveAndBoss(wave: number): SimState {
  const state = freshState(wave);
  seedWaveRng(state, DEFAULT_CONFIG);
  spawnWave(state, DEFAULT_CONFIG);
  spawnHunters(state, DEFAULT_CONFIG);
  spawnBoss(state, DEFAULT_CONFIG);
  return state;
}

function orbitingMines(state: SimState): BossMine[] {
  return state.boss.mines.filter((m) => m.state === 'orbit');
}

function launchedMines(state: SimState): BossMine[] {
  return state.boss.mines.filter((m) => m.state === 'launched');
}

function placeLaser(state: SimState, x: number, y: number, z: number): Laser {
  const laser = state.lasers.find((l) => !l.active) ?? state.lasers[0]!;
  laser.active = true;
  laser.position = { x, y, z };
  laser.velocity = { x: 0, y: 0, z: 0 };
  laser.life = 1;
  return laser;
}

function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function length(v: { x: number; y: number; z: number }): number {
  return Math.hypot(v.x, v.y, v.z);
}

function dot(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

// Fully grown boss: spawnAge past mineGrowDuration so growth is done.
function grownBoss(wave = 4): SimState {
  const state = spawnWaveAndBoss(wave);
  state.boss.spawnAge = Number.POSITIVE_INFINITY;
  return state;
}

describe('bossMineCountForWave', () => {
  it('is 0 on non-boss waves', () => {
    for (const wave of [1, 2, 3, 5, 6, 7, 9, 11, 13, 15]) {
      expect(bossMineCountForWave(wave)).toBe(0);
    }
  });

  it('follows the wave table and caps at bossMaxMines', () => {
    expect(bossMineCountForWave(4)).toBe(4);
    expect(bossMineCountForWave(8)).toBe(6);
    expect(bossMineCountForWave(12)).toBe(8);
    expect(bossMineCountForWave(16)).toBe(10);
    expect(bossMineCountForWave(20)).toBe(12);
    expect(bossMineCountForWave(24)).toBe(14);
    expect(bossMineCountForWave(28)).toBe(16);
    expect(bossMineCountForWave(32)).toBe(16);
    expect(bossMineCountForWave(100)).toBe(16);
  });
});

describe('spawnBoss', () => {
  it('spawns nothing on non-boss waves', () => {
    const state = spawnWaveAndBoss(3);
    expect(state.boss.active).toBe(false);
    expect(state.boss.mines.every((m) => m.state === 'inactive')).toBe(true);
  });

  it('spawns on the far side of the core with 4 orbiting mines on wave 4', () => {
    const state = spawnWaveAndBoss(4);
    const boss = state.boss;
    expect(boss.active).toBe(true);
    // Ship spawns at (0, 0, 28): dominant axis z, opposite sign, coreHalf + 10.
    expect(boss.position).toEqual({ x: 0, y: 0, z: -20 });
    expect(boss.radius).toBe(DEFAULT_CONFIG.bossRadius);
    expect(Math.abs(boss.orbitSpeed)).toBeCloseTo(DEFAULT_CONFIG.bossOrbitSpeed);
    expect(orbitingMines(state)).toHaveLength(4);
    expect(boss.behavior).toBe('standard');
    expect(boss.initialMineCount).toBe(4);
    expect(boss.enraged).toBe(false);
    expect(boss.supplyTimer).toBeCloseTo(DEFAULT_CONFIG.bossSupplyInterval);
    expect(boss.supplyMineIndex).toBe(-1);
    for (const mine of orbitingMines(state)) {
      expect(dist(mine.position, boss.position)).toBeCloseTo(0);
    }
  });

  it('spawns 6 orbiting mines with twinSalvo behavior on wave 8', () => {
    const state = spawnWaveAndBoss(8);
    expect(state.boss.behavior).toBe('twinSalvo');
    expect(state.boss.initialMineCount).toBe(6);
    expect(orbitingMines(state)).toHaveLength(6);
  });

  it('spawns 10 orbiting mines with enragedTwinSalvo behavior on wave 16', () => {
    const state = spawnWaveAndBoss(16);
    expect(state.boss.behavior).toBe('enragedTwinSalvo');
    expect(state.boss.initialMineCount).toBe(10);
    expect(orbitingMines(state)).toHaveLength(10);
  });

  it('is deterministic for a given wave seed', () => {
    const a = spawnWaveAndBoss(4);
    const b = spawnWaveAndBoss(4);
    expect(b.boss.position).toEqual(a.boss.position);
    expect(b.boss.orbitSpeed).toBe(a.boss.orbitSpeed);
    expect(b.boss.orbitAxis).toEqual(a.boss.orbitAxis);
    expect(b.boss.mines.map((m) => m.position)).toEqual(a.boss.mines.map((m) => m.position));
  });
});

describe('boss growth and scale', () => {
  it('grows linearly from mineGrowStartRadius to bossRadius', () => {
    const state = spawnWaveAndBoss(4);
    state.boss.spawnAge = 0;
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.mineGrowStartRadius);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration / 2;
    const mid = DEFAULT_CONFIG.mineGrowStartRadius + (DEFAULT_CONFIG.bossRadius - DEFAULT_CONFIG.mineGrowStartRadius) / 2;
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(mid);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration;
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossRadius);
    expect(bossCurrentScale(state.boss, DEFAULT_CONFIG)).toBeCloseTo(1);
  });

  it('grows boss mine radius linearly from mineGrowStartRadius to bossMineRadius', () => {
    const state = spawnWaveAndBoss(4);
    state.boss.spawnAge = 0;
    expect(bossMineCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.mineGrowStartRadius);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration / 2;
    const mid = DEFAULT_CONFIG.mineGrowStartRadius + (DEFAULT_CONFIG.bossMineRadius - DEFAULT_CONFIG.mineGrowStartRadius) / 2;
    expect(bossMineCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(mid);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration;
    expect(bossMineCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossMineRadius);
    state.boss.spawnAge = Number.POSITIVE_INFINITY;
    expect(bossMineCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossMineRadius);
  });

  it('expands boss mine orbit radius linearly from 0 to bossMineOrbitRadius', () => {
    const state = spawnWaveAndBoss(4);
    state.boss.spawnAge = 0;
    expect(bossMineCurrentOrbitRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(0);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration / 2;
    expect(bossMineCurrentOrbitRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossMineOrbitRadius * 0.5);
    state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration;
    expect(bossMineCurrentOrbitRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossMineOrbitRadius);
    state.boss.spawnAge = Number.POSITIVE_INFINITY;
    expect(bossMineCurrentOrbitRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossMineOrbitRadius);
  });

  it('stays anchored and frozen while growing or held', () => {
    const state = spawnWaveAndBoss(4);
    const spawnPos = { ...state.boss.position };
    // At spawn the orbit radius is 0, so the direction from the boss is
    // undefined; capture phases (age stays 0, so phase alone fixes the
    // direction) and check the first step expands radially only.
    const phasesBefore = orbitingMines(state).map((m) => m.phase);
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.spawnAge).toBeCloseTo(dt);
    expect(state.boss.age).toBe(0);
    expect(state.boss.position).toEqual(spawnPos);
    const expectedDist = (dt / DEFAULT_CONFIG.mineGrowDuration) * DEFAULT_CONFIG.bossMineOrbitRadius;
    const minesAfter = orbitingMines(state);
    expect(minesAfter.map((m) => m.phase)).toEqual(phasesBefore);
    for (const mine of minesAfter) {
      expect(dist(mine.position, state.boss.position)).toBeCloseTo(expectedDist);
      const c = Math.cos(mine.phase);
      const s = Math.sin(mine.phase);
      expect(mine.position.x - state.boss.position.x).toBeCloseTo(expectedDist * (c * mine.u.x + s * mine.v.x));
      expect(mine.position.y - state.boss.position.y).toBeCloseTo(expectedDist * (c * mine.u.y + s * mine.v.y));
      expect(mine.position.z - state.boss.position.z).toBeCloseTo(expectedDist * (c * mine.u.z + s * mine.v.z));
    }

    const held = spawnWaveAndBoss(4);
    held.spawnHoldTimer = 1;
    updateBoss(held, dt, DEFAULT_CONFIG);
    expect(held.boss.spawnAge).toBe(0);
    expect(held.boss.position).toEqual(spawnPos);
  });
});

describe('boss mine initial separation', () => {
  it('places orbiting mines at full radius with pairwise distance at least half the orbit radius', () => {
    for (const wave of [4, 8, 12, 16]) {
      const state = spawnWaveAndBoss(wave);
      state.boss.spawnAge = DEFAULT_CONFIG.mineGrowDuration;
      updateBoss(state, 0, DEFAULT_CONFIG);
      expect(state.boss.age).toBe(0);
      const mines = orbitingMines(state);
      expect(mines.length).toBeGreaterThan(1);
      for (const mine of mines) {
        expect(dist(mine.position, state.boss.position)).toBeCloseTo(DEFAULT_CONFIG.bossMineOrbitRadius);
      }
      let minPairwise = Number.POSITIVE_INFINITY;
      for (let i = 0; i < mines.length; i++) {
        for (let j = i + 1; j < mines.length; j++) {
          const d = dist(mines[i]!.position, mines[j]!.position);
          expect(d).toBeGreaterThan(1e-9); // pairwise distinct
          if (d < minPairwise) minPairwise = d;
        }
      }
      expect(minPairwise).toBeGreaterThanOrEqual(DEFAULT_CONFIG.bossMineOrbitRadius / 2);
    }

    const a = spawnWaveAndBoss(4);
    const b = spawnWaveAndBoss(4);
    expect(b.boss.mines.map((m) => m.phase)).toEqual(a.boss.mines.map((m) => m.phase));
  });
});

describe('boss core orbit', () => {
  it('orbits the core at bossCoreOrbitRadius in its orbit plane', () => {
    const state = grownBoss(4);
    updateBoss(state, dt, DEFAULT_CONFIG);
    const boss = state.boss;
    expect(length(boss.position)).toBeCloseTo(DEFAULT_CONFIG.bossCoreOrbitRadius);
    expect(dot(boss.position, boss.orbitAxis)).toBeCloseTo(0, 6);
    expect(dot(boss.position, boss.velocity)).toBeCloseTo(0, 6);
    expect(length(boss.velocity)).toBeCloseTo(Math.abs(boss.orbitSpeed) * DEFAULT_CONFIG.bossCoreOrbitRadius);
    // Position follows the accumulated angle, not integration.
    const c = Math.cos(boss.angle);
    const s = Math.sin(boss.angle);
    const r = DEFAULT_CONFIG.bossCoreOrbitRadius;
    expect(boss.position.x).toBeCloseTo(r * (c * boss.orbitU.x + s * boss.orbitV.x));
    expect(boss.position.y).toBeCloseTo(r * (c * boss.orbitU.y + s * boss.orbitV.y));
    expect(boss.position.z).toBeCloseTo(r * (c * boss.orbitU.z + s * boss.orbitV.z));
  });

  it('never overlaps the core cube over a full orbit, boss or orbiting mines', () => {
    // Distance from a point to the core AABB (half-extents from config).
    // The boss center must stay at least bossMineOrbitRadius + bossMineRadius
    // from the cube so even a mine pointing straight at it cannot overlap;
    // the cube corner is at coreHalf * sqrt(3) from the center, so the
    // orbit radius must exceed that plus the mine extent.
    const half = DEFAULT_CONFIG.arena.coreHalf;
    const distToCore = (p: { x: number; y: number; z: number }): number => {
      const dx = Math.max(Math.abs(p.x) - half.x, 0);
      const dy = Math.max(Math.abs(p.y) - half.y, 0);
      const dz = Math.max(Math.abs(p.z) - half.z, 0);
      return Math.hypot(dx, dy, dz);
    };
    const state = grownBoss(4);
    // 1200 ticks = 20 s > one full orbit period (2*pi / 0.35 ~= 17.95 s).
    for (let i = 0; i < 1200; i++) {
      updateBoss(state, dt, DEFAULT_CONFIG);
      expect(distToCore(state.boss.position)).toBeGreaterThanOrEqual(
        DEFAULT_CONFIG.bossMineOrbitRadius + DEFAULT_CONFIG.bossMineRadius,
      );
      for (const mine of orbitingMines(state)) {
        expect(distToCore(mine.position)).toBeGreaterThanOrEqual(DEFAULT_CONFIG.bossMineRadius);
      }
    }
  });

  it('keeps orbiting mines at bossMineOrbitRadius from the boss', () => {
    const state = grownBoss(4);
    const before = orbitingMines(state).map((m) => ({ ...m.position }));
    updateBoss(state, dt, DEFAULT_CONFIG);
    const after = orbitingMines(state);
    expect(after).toHaveLength(4);
    for (const mine of after) {
      expect(dist(mine.position, state.boss.position)).toBeCloseTo(DEFAULT_CONFIG.bossMineOrbitRadius);
    }
    expect(after.some((m, i) => dist(m.position, before[i]!) > 1e-9)).toBe(true);
  });
});

describe('laser hits: shrink, expand, launch', () => {
  it('first hit starts the shrink and consumes the laser', () => {
    const state = grownBoss(4);
    const laser = placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(state.boss.scalePhase).toBe('shrinking');
    expect(state.boss.scaleTimer).toBeCloseTo(DEFAULT_CONFIG.bossShrinkDuration);
    expect(orbitingMines(state)).toHaveLength(4);
  });

  it('shrinks linearly to 50% then expands back, launching on expand completion', () => {
    const state = grownBoss(4);
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);

    updateBoss(state, DEFAULT_CONFIG.bossShrinkDuration / 2, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('shrinking');
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossRadius * 0.75);

    updateBoss(state, DEFAULT_CONFIG.bossShrinkDuration / 2, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('expanding');
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossRadius * 0.5);
    expect(launchedMines(state)).toHaveLength(0); // no launch at shrink end

    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('idle');
    expect(bossCurrentRadius(state.boss, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.bossRadius);
    expect(launchedMines(state)).toHaveLength(1);
    expect(orbitingMines(state)).toHaveLength(3);
    const launched = launchedMines(state)[0]!;
    expect(length(launched.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expect(launched.life).toBeCloseTo(DEFAULT_CONFIG.bossMineLife - DEFAULT_CONFIG.bossExpandDuration);
  });

  it('hit during shrink is consumed with no effect', () => {
    const state = grownBoss(4);
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    const laser = placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(state.boss.scalePhase).toBe('shrinking');
    expect(state.boss.scaleTimer).toBeCloseTo(DEFAULT_CONFIG.bossShrinkDuration);
    expect(orbitingMines(state)).toHaveLength(4);
  });

  it('hit while growing is consumed with no effect', () => {
    const state = spawnWaveAndBoss(4);
    const laser = placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(state.boss.active).toBe(true);
    expect(state.boss.scalePhase).toBe('idle');
    expect(orbitingMines(state)).toHaveLength(4);
  });

  it('final hit with no mines left kills the boss for bossScore', () => {
    const state = grownBoss(4);
    for (const mine of state.boss.mines) mine.state = 'inactive';
    const scoreBefore = state.score;
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    expect(state.boss.active).toBe(false);
    expect(state.boss.mines.every((m) => m.state === 'inactive')).toBe(true);
    expect(state.score).toBe(scoreBefore + DEFAULT_CONFIG.bossScore);
    expect(state.explosions.some((e) => e.active && e.kind === 'boss')).toBe(true);
  });
});

describe('launched mines', () => {
  function launchedMineAt(state: SimState, x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): BossMine {
    const mine = state.boss.mines[0]!;
    mine.state = 'launched';
    mine.position = { x, y, z };
    mine.velocity = { x: vx, y: vy, z: vz };
    mine.life = DEFAULT_CONFIG.bossMineLife;
    return mine;
  }

  it('laser destroys a launched mine with a mine explosion and no score', () => {
    const state = grownBoss(4);
    const mine = launchedMineAt(state, 10, 0, 0, 60, 0, 0);
    const laser = placeLaser(state, 10, 0, 0);
    const scoreBefore = state.score;
    checkLaserLaunchedMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(mine.state).toBe('inactive');
    expect(state.score).toBe(scoreBefore);
    expect(state.explosions.some((e) => e.active && e.kind === 'mine')).toBe(true);
  });

  it('laser does not hit orbiting mines', () => {
    const state = grownBoss(4);
    const mine = orbitingMines(state)[0]!;
    const laser = placeLaser(state, mine.position.x, mine.position.y, mine.position.z);
    checkLaserLaunchedMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(true);
    expect(mine.state).toBe('orbit');
  });

  it('launched mine damages the ship; god mode only destroys the mine', () => {
    const state = grownBoss(4);
    const mine = launchedMineAt(state, state.ship.position.x, state.ship.position.y, state.ship.position.z);
    checkLaunchedMineShipCollisions(state, DEFAULT_CONFIG);
    expect(mine.state).toBe('inactive');
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
    expect(state.dying).toBe(true);

    const god = grownBoss(4);
    const godMine = launchedMineAt(god, god.ship.position.x, god.ship.position.y, god.ship.position.z);
    checkLaunchedMineShipCollisions(god, DEFAULT_CONFIG, true);
    expect(godMine.state).toBe('inactive');
    expect(god.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(god.dying).toBe(false);
  });

  it('shielded launched mine is consumed with no hull loss, explosion, or death', () => {
    const state = grownBoss(4);
    const mine = launchedMineAt(state, state.ship.position.x, state.ship.position.y, state.ship.position.z);
    checkLaunchedMineShipCollisions(state, DEFAULT_CONFIG, false, true);
    expect(mine.state).toBe('inactive');
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(state.dying).toBe(false);
    expect(state.explosions.filter((e) => e.active)).toHaveLength(0);
    expect(state.ship.shieldFlashTimer).toBe(DEFAULT_CONFIG.spawnShieldFlashDuration);
  });

  it('launched mine expires after bossMineLife and on arena hit', () => {
    const state = grownBoss(4);
    const expiring = launchedMineAt(state, 0, 0, 0);
    expiring.life = 0.001;
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(expiring.state).toBe('inactive');

    const wall = grownBoss(4);
    const hitting = launchedMineAt(wall, 39.9, 0, 0, DEFAULT_CONFIG.enemyBoltSpeed, 0, 0);
    updateBoss(wall, dt, DEFAULT_CONFIG);
    expect(hitting.state).toBe('inactive');
  });
});

describe('twin salvo and orbit reversal', () => {
  // Drive only the shrink tick so launch-time positions/velocities can
  // be captured before the expand tick launches the mines. updateBoss
  // recomputes orbiting mine positions only after advanceScalePhase
  // launches them, so positions captured here are the launch positions.
  function startShrink(state: SimState): void {
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    updateBoss(state, DEFAULT_CONFIG.bossShrinkDuration, DEFAULT_CONFIG);
  }

  function expectedLedDirection(shipPosition: Vec3, shipVelocity: Vec3, minePosition: Vec3): Vec3 {
    const target: Vec3 = { x: 0, y: 0, z: 0 };
    computeLeadTarget(target, shipPosition, shipVelocity, minePosition, DEFAULT_CONFIG.enemyBoltSpeed);
    const d: Vec3 = { x: target.x - minePosition.x, y: target.y - minePosition.y, z: target.z - minePosition.z };
    const len = length(d);
    return { x: d.x / len, y: d.y / len, z: d.z / len };
  }

  function unitDirection(v: Vec3): Vec3 {
    const len = length(v);
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function angleBetween(a: Vec3, b: Vec3): number {
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (length(a) * length(b)))));
  }

  function unitPerpendicular(v: Vec3, dir: Vec3): { unit: Vec3; magnitude: number } {
    const d = dot(v, dir);
    const perp: Vec3 = { x: v.x - dir.x * d, y: v.y - dir.y * d, z: v.z - dir.z * d };
    const magnitude = length(perp);
    return {
      unit: magnitude > 0 ? { x: perp.x / magnitude, y: perp.y / magnitude, z: perp.z / magnitude } : { x: 0, y: 0, z: 0 },
      magnitude,
    };
  }

  function spreadAngleFor(secondMinePoolIndex: number): number {
    return (
      DEFAULT_CONFIG.bossTwinSalvoSpreadMin +
      (DEFAULT_CONFIG.bossTwinSalvoSpreadMax - DEFAULT_CONFIG.bossTwinSalvoSpreadMin) * (((secondMinePoolIndex * 3) % 8) / 7)
    );
  }

  function expectLedDirection(actual: Vec3, expected: Vec3): void {
    expect(actual.x).toBeCloseTo(expected.x, 10);
    expect(actual.y).toBeCloseTo(expected.y, 10);
    expect(actual.z).toBeCloseTo(expected.z, 10);
  }

  function expectHashedSpread(first: BossMine, second: BossMine, state: SimState): void {
    const angle = angleBetween(first.velocity, second.velocity);
    const secondPoolIndex = state.boss.mines.indexOf(second);
    expect(secondPoolIndex).toBeGreaterThanOrEqual(0);
    expect(angle).toBeCloseTo(spreadAngleFor(secondPoolIndex), 6);
    expect(angle).toBeGreaterThanOrEqual(DEFAULT_CONFIG.bossTwinSalvoSpreadMin);
    expect(angle).toBeLessThanOrEqual(DEFAULT_CONFIG.bossTwinSalvoSpreadMax);
  }

  it('launches first mine led and second at hashed 12-18 degree spread on wave 8', () => {
    const state = grownBoss(8);
    startShrink(state);
    expect(state.boss.scalePhase).toBe('expanding');
    const orbiting = orbitingMines(state);
    expect(orbiting).toHaveLength(6);
    const firstMine = orbiting[0]!;
    const firstMinePosition = { ...firstMine.position };
    const shipPosition = { ...state.ship.position };
    const shipVelocity = { ...state.ship.velocity };
    const expectedLed = expectedLedDirection(shipPosition, shipVelocity, firstMinePosition);
    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('idle');
    expect(launchedMines(state)).toHaveLength(2);
    expect(orbitingMines(state)).toHaveLength(4);
    const [firstLaunched, secondLaunched] = launchedMines(state);
    expect(firstLaunched).toBe(firstMine);
    expect(length(firstLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expect(length(secondLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expectLedDirection(unitDirection(firstLaunched!.velocity), expectedLed);
    expectHashedSpread(firstLaunched!, secondLaunched!, state);
  });

  it('rotates second mine toward ship lateral velocity over boss tangent fallback', () => {
    const state = grownBoss(8);
    startShrink(state);
    expect(state.boss.scalePhase).toBe('expanding');
    const firstMine = orbitingMines(state)[0]!;
    const firstMinePosition = { ...firstMine.position };
    // Ship 20 u along +Z from the boss, moving at enemyBoltSpeed along
    // +X. The led direction then has a large component along the ship's
    // motion, leaving a lateral projection (~42.5 u/s) that dominates
    // the boss tangent projection (~6.2 u/s, verified numerically).
    state.ship.position = { x: state.boss.position.x, y: state.boss.position.y, z: state.boss.position.z + 20 };
    state.ship.velocity = { x: DEFAULT_CONFIG.enemyBoltSpeed, y: 0, z: 0 };
    const shipPosition = { ...state.ship.position };
    const shipVelocity = { ...state.ship.velocity };
    const bossVelocity = { ...state.boss.velocity };
    const expectedLed = expectedLedDirection(shipPosition, shipVelocity, firstMinePosition);
    const lateral = unitPerpendicular(shipVelocity, expectedLed);
    const tangent = unitPerpendicular(bossVelocity, expectedLed);
    expect(lateral.magnitude).toBeGreaterThanOrEqual(1.0);
    expect(lateral.magnitude).toBeGreaterThan(5 * tangent.magnitude);
    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('idle');
    const [firstLaunched, secondLaunched] = launchedMines(state);
    expect(launchedMines(state)).toHaveLength(2);
    expect(length(firstLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expect(length(secondLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expectLedDirection(unitDirection(firstLaunched!.velocity), expectedLed);
    const firstLateral = dot(unitDirection(firstLaunched!.velocity), lateral.unit);
    const secondLateral = dot(unitDirection(secondLaunched!.velocity), lateral.unit);
    expect(firstLateral).toBeCloseTo(0, 10);
    expect(secondLateral).toBeGreaterThan(firstLateral);
    expect(secondLateral).toBeGreaterThan(0.1); // sin(12 deg) ~= 0.208
    expectHashedSpread(firstLaunched!, secondLaunched!, state);
  });

  it('falls back to boss orbit tangent when ship velocity is zero', () => {
    const state = grownBoss(8);
    startShrink(state);
    expect(state.boss.scalePhase).toBe('expanding');
    const firstMine = orbitingMines(state)[0]!;
    const firstMinePosition = { ...firstMine.position };
    state.ship.velocity = { x: 0, y: 0, z: 0 };
    const shipPosition = { ...state.ship.position };
    const shipVelocity = { ...state.ship.velocity };
    // boss.velocity was recomputed by the shrink updateBoss call. The
    // expand tick recomputes it ~1 deg later, which does not change
    // the toward-tangent invariants asserted below.
    const bossVelocity = { ...state.boss.velocity };
    const expectedLed = expectedLedDirection(shipPosition, shipVelocity, firstMinePosition);
    const tangent = unitPerpendicular(bossVelocity, expectedLed);
    expect(length(shipVelocity)).toBe(0);
    expect(tangent.magnitude).toBeGreaterThan(1.0);
    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('idle');
    const [firstLaunched, secondLaunched] = launchedMines(state);
    expect(launchedMines(state)).toHaveLength(2);
    expect(length(firstLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expect(length(secondLaunched!.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expectLedDirection(unitDirection(firstLaunched!.velocity), expectedLed);
    const firstTangent = dot(unitDirection(firstLaunched!.velocity), tangent.unit);
    const secondTangent = dot(unitDirection(secondLaunched!.velocity), tangent.unit);
    expect(firstTangent).toBeCloseTo(0, 10);
    expect(secondTangent).toBeGreaterThan(firstTangent);
    expect(secondTangent).toBeGreaterThan(0.1); // sin(12 deg) ~= 0.208
    expectHashedSpread(firstLaunched!, secondLaunched!, state);
  });

  it('launches only one mine when only one orbiting mine remains', () => {
    const state = grownBoss(8);
    for (const mine of state.boss.mines) if (mine.state === 'orbit' && mine !== orbitingMines(state)[0]) mine.state = 'inactive';
    expect(orbitingMines(state)).toHaveLength(1);
    const loneMine = orbitingMines(state)[0]!;
    startShrink(state);
    const loneMinePosition = { ...loneMine.position };
    const shipPosition = { ...state.ship.position };
    const shipVelocity = { ...state.ship.velocity };
    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(launchedMines(state)).toHaveLength(1);
    expect(orbitingMines(state)).toHaveLength(0);
    const launched = launchedMines(state)[0]!;
    expect(launched).toBe(loneMine);
    expect(length(launched.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    // Lone launch is unspread: direction equals the raw lead direction.
    expectLedDirection(unitDirection(launched.velocity), expectedLedDirection(shipPosition, shipVelocity, loneMinePosition));
  });

  it('flips orbitSpeed sign on a shrink-starting hit for twin behaviors, not standard', () => {
    const twin = grownBoss(8);
    const before = twin.boss.orbitSpeed;
    placeLaser(twin, twin.boss.position.x, twin.boss.position.y, twin.boss.position.z);
    checkLaserBossCollisions(twin, DEFAULT_CONFIG);
    expect(twin.boss.orbitSpeed).toBe(-before);
    expect(Math.abs(twin.boss.orbitSpeed)).toBe(Math.abs(before));

    const standard = grownBoss(4);
    const standardBefore = standard.boss.orbitSpeed;
    placeLaser(standard, standard.boss.position.x, standard.boss.position.y, standard.boss.position.z);
    checkLaserBossCollisions(standard, DEFAULT_CONFIG);
    expect(standard.boss.orbitSpeed).toBe(standardBefore);
  });
});

describe('enraged-kind hit reverses orbit and rotates plane', () => {
  function snapshotBasis(state: SimState): { orbitU: Vec3; orbitV: Vec3; orbitAxis: Vec3 } {
    return {
      orbitU: { ...state.boss.orbitU },
      orbitV: { ...state.boss.orbitV },
      orbitAxis: { ...state.boss.orbitAxis },
    };
  }

  function hitBoss(state: SimState): void {
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
  }

  it('wave 12 enraged flips and rotates 30° before the runtime enraged flag', () => {
    const state = grownBoss(12);
    expect(state.boss.behavior).toBe('enraged');
    expect(state.boss.enraged).toBe(false);
    const beforeSpeed = state.boss.orbitSpeed;
    const before = snapshotBasis(state);
    const beforePosition = { ...state.boss.position };
    hitBoss(state);
    expect(state.boss.orbitSpeed).toBe(-beforeSpeed);
    expect(Math.abs(state.boss.orbitSpeed)).toBe(Math.abs(beforeSpeed));
    expect(state.boss.position).toEqual(beforePosition);
    // Basis stays mutually orthonormal after the rotation.
    for (const v of [state.boss.orbitU, state.boss.orbitV, state.boss.orbitAxis]) {
      expect(length(v)).toBeCloseTo(1, 10);
    }
    expect(dot(state.boss.orbitU, state.boss.orbitV)).toBeCloseTo(0, 10);
    expect(dot(state.boss.orbitU, state.boss.orbitAxis)).toBeCloseTo(0, 10);
    expect(dot(state.boss.orbitV, state.boss.orbitAxis)).toBeCloseTo(0, 10);
    expect(dot(before.orbitAxis, state.boss.orbitAxis)).toBeCloseTo(Math.cos(Math.PI / 6), 10);
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(length(state.boss.position)).toBeCloseTo(DEFAULT_CONFIG.bossCoreOrbitRadius, 10);
    expect(dot(state.boss.position, state.boss.orbitAxis)).toBeCloseTo(0, 10);
  });

  it('wave 16 enragedTwinSalvo flips exactly once and rotates 30°', () => {
    const state = grownBoss(16);
    expect(state.boss.behavior).toBe('enragedTwinSalvo');
    const beforeSpeed = state.boss.orbitSpeed;
    const beforeAxis = { ...state.boss.orbitAxis };
    hitBoss(state);
    expect(state.boss.orbitSpeed).toBe(-beforeSpeed);
    expect(Math.abs(state.boss.orbitSpeed)).toBe(Math.abs(beforeSpeed));
    expect(dot(beforeAxis, state.boss.orbitAxis)).toBeCloseTo(Math.cos(Math.PI / 6), 10);
  });

  it('twinSalvo flips without rotating; standard is unchanged', () => {
    const twin = grownBoss(8);
    const twinBeforeSpeed = twin.boss.orbitSpeed;
    const twinBefore = snapshotBasis(twin);
    hitBoss(twin);
    expect(twin.boss.orbitSpeed).toBe(-twinBeforeSpeed);
    expect(twin.boss.orbitU).toEqual(twinBefore.orbitU);
    expect(twin.boss.orbitV).toEqual(twinBefore.orbitV);
    expect(twin.boss.orbitAxis).toEqual(twinBefore.orbitAxis);

    const standard = grownBoss(4);
    const standardBeforeSpeed = standard.boss.orbitSpeed;
    const standardBefore = snapshotBasis(standard);
    hitBoss(standard);
    expect(standard.boss.orbitSpeed).toBe(standardBeforeSpeed);
    expect(standard.boss.orbitU).toEqual(standardBefore.orbitU);
    expect(standard.boss.orbitV).toEqual(standardBefore.orbitV);
    expect(standard.boss.orbitAxis).toEqual(standardBefore.orbitAxis);
  });

  it('rotations are cumulative: two shrink-starting hits rotate 60° and restore speed sign', () => {
    const state = grownBoss(12);
    const originalSpeed = state.boss.orbitSpeed;
    const originalAxis = { ...state.boss.orbitAxis };
    hitBoss(state);
    updateBoss(state, DEFAULT_CONFIG.bossShrinkDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('expanding');
    updateBoss(state, DEFAULT_CONFIG.bossExpandDuration, DEFAULT_CONFIG);
    expect(state.boss.scalePhase).toBe('idle');
    expect(orbitingMines(state).length).toBeGreaterThan(0);
    hitBoss(state);
    // Approximately 60°: the radial axis drifted slightly while the boss
    // orbited through shrink/expand, so the two 30° rotations are about
    // different axes and the total is not exactly cos(pi/3).
    expect(dot(originalAxis, state.boss.orbitAxis)).toBeCloseTo(Math.cos(Math.PI / 3), 3);
    expect(state.boss.orbitSpeed).toBe(originalSpeed);
  });

  it('does not rotate on hits while shrinking or growing', () => {
    const shrinking = grownBoss(12);
    hitBoss(shrinking);
    expect(shrinking.boss.scalePhase).toBe('shrinking');
    const axisAfterFirst = { ...shrinking.boss.orbitAxis };
    const speedAfterFirst = shrinking.boss.orbitSpeed;
    hitBoss(shrinking);
    expect(shrinking.boss.orbitAxis).toEqual(axisAfterFirst);
    expect(shrinking.boss.orbitSpeed).toBe(speedAfterFirst);

    const growing = spawnWaveAndBoss(12);
    expect(growing.boss.spawnAge).toBeLessThan(DEFAULT_CONFIG.mineGrowDuration);
    const growingAxis = { ...growing.boss.orbitAxis };
    const growingSpeed = growing.boss.orbitSpeed;
    hitBoss(growing);
    expect(growing.boss.orbitAxis).toEqual(growingAxis);
    expect(growing.boss.orbitSpeed).toBe(growingSpeed);
    expect(growing.boss.scalePhase).toBe('idle');
  });
});

describe('enrage', () => {
  function deactivateOrbiting(state: SimState, keep: number): void {
    const mines = orbitingMines(state);
    for (let i = keep; i < mines.length; i++) mines[i]!.state = 'inactive';
  }

  it('enrages once when orbiting mines fall below 50% on wave 12', () => {
    const state = grownBoss(12);
    expect(state.boss.behavior).toBe('enraged');
    expect(orbitingMines(state)).toHaveLength(8);
    const before = state.boss.orbitSpeed;
    deactivateOrbiting(state, 5); // 5*2 = 10 >= 8: not below half
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.enraged).toBe(false);
    expect(state.boss.orbitSpeed).toBe(before);
    deactivateOrbiting(state, 3); // 3*2 = 6 < 8: below half
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.enraged).toBe(true);
    expect(state.boss.orbitSpeed).toBeCloseTo(before * DEFAULT_CONFIG.bossEnrageMultiplier);
    const enragedSpeed = state.boss.orbitSpeed;
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.orbitSpeed).toBe(enragedSpeed); // multiplied once only
  });

  it('does not enrage for non-enraged behaviors below 50%', () => {
    const state = grownBoss(8);
    const before = state.boss.orbitSpeed;
    deactivateOrbiting(state, 1);
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.enraged).toBe(false);
    expect(state.boss.orbitSpeed).toBe(before);
  });
});

describe('enraged boss bolt shooting', () => {
  // Pin the boss at bossCoreOrbitRadius along +Z (orbitSpeed 0, angle 0),
  // so updateBoss recomputes the same position every tick. Ship at
  // (0, 0, 28) is then 6 u away with clear line of sight.
  function stationaryEnragedBoss(wave = 12): SimState {
    const state = grownBoss(wave);
    state.boss.enraged = true;
    state.boss.orbitU = { x: 0, y: 0, z: 1 };
    state.boss.orbitV = { x: 1, y: 0, z: 0 };
    state.boss.orbitSpeed = 0;
    state.boss.angle = 0;
    state.ship.position = { x: 0, y: 0, z: 28 };
    state.ship.velocity = { x: 0, y: 0, z: 0 };
    return state;
  }

  function activeBolts(state: SimState) {
    return state.enemyBolts.filter((b) => b.active);
  }

  function runUntilBolt(state: SimState, maxTicks = 30, target = 1) {
    for (let i = 0; i < maxTicks && activeBolts(state).length < target; i++) {
      updateBoss(state, dt, DEFAULT_CONFIG);
    }
    return activeBolts(state);
  }

  it('resets shooting state on spawn', () => {
    const state = spawnWaveAndBoss(12);
    expect(state.boss.shootState).toBe('idle');
    expect(state.boss.shootTimer).toBe(0);
    expect(state.boss.shootCooldownTimer).toBe(0);
  });

  it('does not shoot before enraging, on enraged or enragedTwinSalvo waves', () => {
    for (const wave of [12, 16]) {
      const state = stationaryEnragedBoss(wave);
      state.boss.enraged = false;
      for (let i = 0; i < 30; i++) updateBoss(state, dt, DEFAULT_CONFIG);
      expect(state.boss.shootState).toBe('idle');
      expect(activeBolts(state)).toHaveLength(0);
    }
  });

  it('starts charging on the same tick the boss enrages', () => {
    const state = stationaryEnragedBoss(12);
    state.boss.enraged = false;
    const mines = orbitingMines(state);
    for (let i = 3; i < mines.length; i++) mines[i]!.state = 'inactive'; // 3*2 < 8
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.enraged).toBe(true);
    expect(state.boss.shootState).toBe('charge');
    expect(state.boss.shootTimer).toBeCloseTo(DEFAULT_CONFIG.skirmisherChargeDuration);
    expect(activeBolts(state)).toHaveLength(0);
  });

  it('charges for skirmisherChargeDuration, then fires a velocity-led bolt', () => {
    const state = stationaryEnragedBoss(12);
    state.ship.velocity = { x: 10, y: 0, z: 0 };
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.shootState).toBe('charge');
    expect(state.boss.shootTimer).toBeCloseTo(DEFAULT_CONFIG.skirmisherChargeDuration);
    expect(activeBolts(state)).toHaveLength(0);

    // 21 ticks of dt nominally drain 0.35 s, but the residual float
    // epsilon keeps the charge alive for a 22nd tick.
    for (let i = 0; i < 22; i++) updateBoss(state, dt, DEFAULT_CONFIG);
    const bolts = activeBolts(state);
    expect(bolts).toHaveLength(1);
    const bolt = bolts[0]!;
    // Spawned bossCurrentRadius + 0.5 ahead of the boss along +Z.
    expect(bolt.position).toEqual({ x: 0, y: 0, z: 24 });
    expect(length(bolt.velocity)).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
    expect(bolt.life).toBeCloseTo(DEFAULT_CONFIG.enemyBoltLife);
    // Lead from (0, 0, 24): distance 4 -> target x = 10 * 4 / 60,
    // so vx / vz = (10 * 4 / 60) / 4 = 1 / 6.
    expect(bolt.velocity.x).toBeGreaterThan(0);
    expect(bolt.velocity.x / bolt.velocity.z).toBeCloseTo(1 / 6, 6);
    expect(bolt.velocity.y).toBeCloseTo(0);
    expect(state.flags.enemyBoltFired).toBe(true);
    expect(state.flags.enemyBoltPosition).toEqual({ x: 0, y: 0, z: 22 });
    expect(state.boss.shootState).toBe('idle');
    expect(state.boss.shootCooldownTimer).toBeCloseTo(DEFAULT_CONFIG.skirmisherCooldown);
  });

  it('fires straight at a stationary ship', () => {
    const state = stationaryEnragedBoss(12);
    const bolts = runUntilBolt(state);
    expect(bolts).toHaveLength(1);
    expect(bolts[0]!.velocity.x).toBeCloseTo(0);
    expect(bolts[0]!.velocity.y).toBeCloseTo(0);
    expect(bolts[0]!.velocity.z).toBeCloseTo(DEFAULT_CONFIG.enemyBoltSpeed);
  });

  it('cools down before charging again', () => {
    const state = stationaryEnragedBoss(12);
    expect(runUntilBolt(state)).toHaveLength(1);
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(activeBolts(state)).toHaveLength(1); // no second bolt during cooldown
    state.boss.shootCooldownTimer = 0;
    expect(runUntilBolt(state, 30, 2)).toHaveLength(2);
  });

  it('does not charge through the core', () => {
    const state = stationaryEnragedBoss(12);
    state.boss.orbitU = { x: 0, y: 0, z: -1 }; // boss at (0, 0, -22)
    state.ship.position = { x: 0, y: 0, z: 20 }; // 42 u away, segment crosses the core
    for (let i = 0; i < 30; i++) updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.shootState).toBe('idle');
    expect(activeBolts(state)).toHaveLength(0);
  });

  it('does not charge beyond skirmisherFireRange', () => {
    const state = stationaryEnragedBoss(12);
    state.ship.position = { x: 40, y: 40, z: 22 }; // ~56.6 u away, clear LOS along z = 22
    for (let i = 0; i < 30; i++) updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.shootState).toBe('idle');
    expect(activeBolts(state)).toHaveLength(0);
  });

  it('does not charge while dying or mid shrink/expand', () => {
    const dying = stationaryEnragedBoss(12);
    dying.dying = true;
    for (let i = 0; i < 30; i++) updateBoss(dying, dt, DEFAULT_CONFIG);
    expect(dying.boss.shootState).toBe('idle');
    expect(activeBolts(dying)).toHaveLength(0);

    const shrinking = stationaryEnragedBoss(12);
    shrinking.boss.scalePhase = 'shrinking';
    shrinking.boss.scaleTimer = 10; // stays mid-phase for the whole test
    for (let i = 0; i < 30; i++) updateBoss(shrinking, dt, DEFAULT_CONFIG);
    expect(shrinking.boss.shootState).toBe('idle');
    expect(activeBolts(shrinking)).toHaveLength(0);
  });

  it('cancels a charge when a shrink starts', () => {
    const state = stationaryEnragedBoss(12);
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.shootState).toBe('charge');
    state.boss.scalePhase = 'shrinking';
    state.boss.scaleTimer = 10;
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.shootState).toBe('idle');
    expect(state.boss.shootTimer).toBe(0);
    expect(activeBolts(state)).toHaveLength(0);
  });
});

describe('supply mine', () => {
  it('ejects a gold-carrier mine at the supply interval, max one active', () => {
    const state = grownBoss(4);
    expect(state.boss.supplyTimer).toBeCloseTo(DEFAULT_CONFIG.bossSupplyInterval);
    expect(state.mines.every((m) => !m.active)).toBe(true);
    for (let i = 0; i < DEFAULT_CONFIG.bossSupplyInterval - 1; i++) updateBoss(state, 1, DEFAULT_CONFIG);
    expect(state.mines.every((m) => !m.active)).toBe(true);
    updateBoss(state, 1, DEFAULT_CONFIG);
    const active = state.mines.filter((m) => m.active);
    expect(active).toHaveLength(1);
    const supply = active[0]!;
    expect(state.boss.supplyMineIndex).toBe(state.mines.indexOf(supply));
    expect(supply.isGoldCarrier).toBe(true);
    expect(supply.radius).toBe(DEFAULT_CONFIG.goldCarrierRadius);
    expect(supply.spawnAge).toBe(0);
    expect(supply.bobAxis).toEqual({ x: 0, y: 1, z: 0 });
    expect(supply.bobPhase).toBe(0);
    expect(supply.position).toEqual({ ...state.boss.position });
    expect(supply.velocity).toEqual({ ...state.boss.velocity });
    for (let i = 0; i < DEFAULT_CONFIG.bossSupplyInterval; i++) updateBoss(state, 1, DEFAULT_CONFIG);
    expect(state.mines.filter((m) => m.active)).toHaveLength(1);
    expect(state.boss.supplyMineIndex).toBe(state.mines.indexOf(supply));
  });

  it('is frozen during spawnHoldTimer and during growth', () => {
    const held = spawnWaveAndBoss(4);
    held.spawnHoldTimer = 1;
    updateBoss(held, 1, DEFAULT_CONFIG);
    expect(held.boss.supplyTimer).toBeCloseTo(DEFAULT_CONFIG.bossSupplyInterval);
    expect(held.mines.every((m) => !m.active)).toBe(true);

    const growing = spawnWaveAndBoss(4);
    updateBoss(growing, dt, DEFAULT_CONFIG);
    expect(growing.boss.supplyTimer).toBeCloseTo(DEFAULT_CONFIG.bossSupplyInterval);
  });

  it('clears the supply mine when the boss dies and self-heals when it is destroyed', () => {
    const state = grownBoss(4);
    state.boss.supplyTimer = 0.001;
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.supplyMineIndex).toBeGreaterThanOrEqual(0);
    const supply = state.mines[state.boss.supplyMineIndex]!;
    expect(supply.active).toBe(true);
    supply.active = false;
    updateBoss(state, dt, DEFAULT_CONFIG);
    expect(state.boss.supplyMineIndex).toBe(-1);

    state.boss.supplyTimer = 0.001;
    updateBoss(state, dt, DEFAULT_CONFIG);
    const ejected = state.mines[state.boss.supplyMineIndex]!;
    expect(ejected.active).toBe(true);
    for (const mine of state.boss.mines) mine.state = 'inactive';
    placeLaser(state, state.boss.position.x, state.boss.position.y, state.boss.position.z);
    checkLaserBossCollisions(state, DEFAULT_CONFIG);
    expect(state.boss.active).toBe(false);
    expect(ejected.active).toBe(false);
    expect(state.boss.supplyMineIndex).toBe(-1);
  });
});

describe('wave-clear gate', () => {
  it('active boss blocks wave clear; deactivating it advances the wave', () => {
    const state = spawnWaveAndBoss(4);
    for (const mine of state.mines) mine.active = false;
    for (const enemy of state.enemies) enemy.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(4);
    expect(state.flags.waveCleared).toBe(false);

    state.boss.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(5);
    expect(state.flags.waveCleared).toBe(true);
  });
});
