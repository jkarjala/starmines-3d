import { describe, expect, it } from 'vitest';
import { createBoss } from '../sim/boss';
import type { Boss } from '../sim/boss';
import { DEFAULT_CONFIG } from '../sim/config';
import { createEnemies } from '../sim/enemies';
import type { Enemy } from '../sim/enemies';
import type { Mine } from '../sim/mines';
import { createVec3 } from '../sim/vec3';
import { rayPredictedSphere, raycastAim } from './aim';
import type { AimResult } from './aim';

function makeMine(x: number, y: number, z: number, overrides: Partial<Mine> = {}): Mine {
  return {
    active: true,
    position: { x, y, z },
    velocity: { x: 0, y: 0, z: 0 },
    bobPhase: 0,
    bobAxis: { x: 0, y: 1, z: 0 },
    radius: DEFAULT_CONFIG.mineRadius,
    spawnAge: Number.POSITIVE_INFINITY, // fully grown
    isGoldCarrier: false,
    ...overrides,
  };
}

function makeEnemy(x: number, y: number, z: number, overrides: Partial<Enemy> = {}): Enemy {
  const enemy = createEnemies(1)[0]!;
  enemy.active = true;
  enemy.kind = 'skirmisher';
  enemy.position = { x, y, z };
  enemy.radius = DEFAULT_CONFIG.skirmisherRadius;
  return { ...enemy, ...overrides };
}

function makeBoss(x: number, y: number, z: number, overrides: Partial<Boss> = {}): Boss {
  const boss = createBoss();
  boss.active = true;
  boss.position = { x, y, z };
  boss.spawnAge = Number.POSITIVE_INFINITY; // fully grown
  return { ...boss, ...overrides };
}

function aim(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  mines: Mine[] = [],
  enemies: Enemy[] = [],
  boss?: Boss,
) {
  const out = createVec3();
  const result: AimResult = { mineIndex: -1, enemyIndex: -1, bossHit: false };
  const hit = raycastAim(origin, dir, mines, enemies, DEFAULT_CONFIG, out, result, boss);
  return { hit, out, result };
}

describe('raycastAim', () => {
  it('hits the core entry when aiming through the corridor', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 });
    // Core entry (z=10) is nearer than the outer wall (z=-40).
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 });
  });

  it('hits the outer wall sideways', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 1, y: 0, z: 0 });
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 40, y: 0, z: 28 });
  });

  it('hits a mine nearer than the arena', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20)]);
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(22); // 20 + hit radius 2.0
  });

  it('hits the bobbed mine center, not the base position', () => {
    const mine = makeMine(0, 0, 20, { bobAxis: { x: 0, y: 0, z: 1 }, bobPhase: Math.PI / 2 });
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [mine]);
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(22.6); // effective center 20.6 + 2.0
  });

  it('misses a mine beyond the visual spike radius', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(2.1, 0, 20)]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 }); // falls through to the core
  });

  it('nearest mine wins', () => {
    const { hit, out } = aim(
      { x: 0, y: 0, z: 28 },
      { x: 0, y: 0, z: -1 },
      [makeMine(0, 0, 15), makeMine(0, 0, 20)],
    );
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(22);
  });

  it('uses the growing radius for a just-spawned mine', () => {
    // spawnAge 0 -> current radius 0.1, hit radius 0.125: a ray 0.5 u
    // off-axis misses, where a full-size mine (hit radius 2.0) would hit.
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0.5, 0, 20, { spawnAge: 0 })]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 }); // falls through to the core
  });

  it('ignores inactive mines', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20, { active: false })]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 });
  });

  it('reports the hit mine index, -1 for arena hits', () => {
    const result: AimResult = { mineIndex: 99, enemyIndex: 99, bossHit: true };
    const out = createVec3();
    raycastAim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20), makeMine(0, 0, 15)], [], DEFAULT_CONFIG, out, result);
    expect(result.mineIndex).toBe(0); // nearer along the ray: z=20 (t=6) beats z=15 (t=11)
    expect(result.enemyIndex).toBe(-1);
    raycastAim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [], DEFAULT_CONFIG, out, result);
    expect(result.mineIndex).toBe(-1);
    expect(result.enemyIndex).toBe(-1);
  });

  it('hits a hunter nearer than the arena', () => {
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [makeEnemy(0, 0, 20)]);
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(21.4); // entry: 28 - (8 - skirmisher radius 1.4)
    expect(result.enemyIndex).toBe(0);
    expect(result.mineIndex).toBe(-1);
  });

  it('misses a growing hunter 0.5 u off-axis that would hit at full radius', () => {
    // spawnAge 0 -> current radius 0.1: a ray 0.5 u off-axis misses,
    // where a full-size hunter (radius 1.4) would hit.
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [makeEnemy(0.5, 0, 20, { spawnAge: 0 })]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 }); // falls through to the core
    expect(result.enemyIndex).toBe(-1);
  });

  it('hits a growing hunter dead-centre', () => {
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [makeEnemy(0, 0, 20, { spawnAge: 0 })]);
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(20.1); // entry: hunter z 20 + current radius 0.1
    expect(result.enemyIndex).toBe(0);
  });

  it('nearest of mine and hunter wins', () => {
    const mineFirst = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20)], [makeEnemy(0, 0, 15)]);
    expect(mineFirst.result.mineIndex).toBe(0);
    expect(mineFirst.result.enemyIndex).toBe(-1);
    const enemyFirst = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 15)], [makeEnemy(0, 0, 20)]);
    expect(enemyFirst.result.enemyIndex).toBe(0);
    expect(enemyFirst.result.mineIndex).toBe(-1);
  });

  it('ignores inactive hunters', () => {
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [makeEnemy(0, 0, 20, { active: false })]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 });
    expect(result.enemyIndex).toBe(-1);
  });

  it('hits the boss sphere nearer than the arena', () => {
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [], makeBoss(0, 0, 20));
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(21.5); // entry: boss z 20 + bossRadius 1.5
    expect(result.bossHit).toBe(true);
    expect(result.mineIndex).toBe(-1);
    expect(result.enemyIndex).toBe(-1);
  });

  it('hits a launched boss mine', () => {
    const boss = makeBoss(0, 0, 10);
    boss.mines[0]!.state = 'launched';
    boss.mines[0]!.position = { x: 0, y: 0, z: 20 };
    const { hit, out, result } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [], boss);
    expect(hit).toBe(true);
    expect(out.z).toBeCloseTo(20.625); // entry: mine z 20 + bossMineRadius 0.5 * 1.25
    expect(result.bossHit).toBe(true);
  });

  it('ignores orbiting boss mines and inactive bosses', () => {
    const orbiting = makeBoss(10, 0, 10); // off-axis: ray misses the sphere
    orbiting.mines[0]!.state = 'orbit';
    orbiting.mines[0]!.position = { x: 0, y: 0, z: 20 };
    const miss = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [], orbiting);
    expect(miss.out).toEqual({ x: 0, y: 0, z: 10 }); // falls through to the core
    expect(miss.result.bossHit).toBe(false);
    const inactive = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], [], makeBoss(0, 0, 20, { active: false }));
    expect(inactive.out).toEqual({ x: 0, y: 0, z: 10 });
    expect(inactive.result.bossHit).toBe(false);
  });

  it('nearest of mine and boss wins', () => {
    const mineFirst = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20)], [], makeBoss(0, 0, 15));
    expect(mineFirst.result.mineIndex).toBe(0);
    expect(mineFirst.result.bossHit).toBe(false);
    const bossFirst = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 15)], [], makeBoss(0, 0, 20));
    expect(bossFirst.result.bossHit).toBe(true);
    expect(bossFirst.result.mineIndex).toBe(-1);
  });

  it('ignores the core when the origin is already inside it', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: -40 });
  });
});

describe('rayPredictedSphere', () => {
  const origin = { x: 0, y: 0, z: 28 };
  const dir = { x: 0, y: 0, z: -1 };

  it('hits a predicted sphere dead-centre', () => {
    expect(rayPredictedSphere(origin, dir, 0, 0, 20, 2, DEFAULT_CONFIG)).toBe(6);
  });

  it('misses an off-axis predicted sphere', () => {
    expect(rayPredictedSphere(origin, dir, 3, 0, 20, 2, DEFAULT_CONFIG)).toBe(Infinity);
  });

  it('is blocked when the core lies between origin and sphere', () => {
    // Sphere entry t=26, core entry t=18.
    expect(rayPredictedSphere(origin, dir, 0, 0, 0, 2, DEFAULT_CONFIG)).toBe(Infinity);
  });

  it('is blocked when the sphere is beyond the outer wall', () => {
    // Sphere entry t=71, outer-box exit t=68.
    expect(rayPredictedSphere(origin, dir, 0, 0, -45, 2, DEFAULT_CONFIG)).toBe(Infinity);
  });

  it('returns Infinity when the sphere is behind the origin', () => {
    expect(rayPredictedSphere(origin, dir, 0, 0, 35, 1, DEFAULT_CONFIG)).toBe(Infinity);
  });
});
