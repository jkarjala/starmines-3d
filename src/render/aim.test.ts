import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../sim/config';
import type { Mine } from '../sim/mines';
import { createVec3 } from '../sim/vec3';
import { raycastAim } from './aim';
import type { AimResult } from './aim';

const arena = DEFAULT_CONFIG.arena;

function makeMine(x: number, y: number, z: number, overrides: Partial<Mine> = {}): Mine {
  return {
    active: true,
    position: { x, y, z },
    velocity: { x: 0, y: 0, z: 0 },
    bobPhase: 0,
    bobAxis: { x: 0, y: 1, z: 0 },
    radius: DEFAULT_CONFIG.mineRadius,
    ...overrides,
  };
}

function aim(origin: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, mines: Mine[] = []) {
  const out = createVec3();
  const hit = raycastAim(origin, dir, mines, arena, out);
  return { hit, out };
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

  it('ignores inactive mines', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20, { active: false })]);
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: 10 });
  });

  it('reports the hit mine index, -1 for arena hits', () => {
    const result: AimResult = { mineIndex: 99 };
    const out = createVec3();
    raycastAim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [makeMine(0, 0, 20), makeMine(0, 0, 15)], arena, out, result);
    expect(result.mineIndex).toBe(0); // nearer along the ray: z=20 (t=6) beats z=15 (t=11)
    raycastAim({ x: 0, y: 0, z: 28 }, { x: 0, y: 0, z: -1 }, [], arena, out, result);
    expect(result.mineIndex).toBe(-1);
  });

  it('ignores the core when the origin is already inside it', () => {
    const { hit, out } = aim({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    expect(hit).toBe(true);
    expect(out).toEqual({ x: 0, y: 0, z: -40 });
  });
});
