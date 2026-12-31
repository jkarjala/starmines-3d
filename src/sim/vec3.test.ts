import { describe, expect, it } from 'vitest';
import { computeLeadTarget, createVec3, vec3Add, vec3Copy, vec3Cross, vec3Dot, vec3Length, vec3LengthSq, vec3Lerp, vec3Normalize, vec3Scale, vec3Set, vec3Sub, vec3Zero } from './vec3';

describe('vec3', () => {
  it('add/sub/scale', () => {
    const out = createVec3();
    vec3Add(out, { x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 });
    expect(out).toEqual({ x: 5, y: 7, z: 9 });
    vec3Sub(out, { x: 5, y: 7, z: 9 }, { x: 1, y: 2, z: 3 });
    expect(out).toEqual({ x: 4, y: 5, z: 6 });
    vec3Scale(out, { x: 1, y: -2, z: 3 }, 2);
    expect(out).toEqual({ x: 2, y: -4, z: 6 });
  });

  it('dot, length, lengthSq', () => {
    expect(vec3Dot({ x: 1, y: 2, z: 3 }, { x: 4, y: -5, z: 6 })).toBe(12);
    expect(vec3LengthSq({ x: 3, y: 4, z: 0 })).toBe(25);
    expect(vec3Length({ x: 3, y: 4, z: 0 })).toBe(5);
  });

  it('cross', () => {
    const out = createVec3();
    vec3Cross(out, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    expect(out).toEqual({ x: 0, y: 0, z: 1 });
    vec3Cross(out, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 });
    expect(out).toEqual({ x: 0, y: 0, z: -1 });
  });

  it('normalize, zero vector returns false and leaves out unchanged', () => {
    const out = createVec3(9, 9, 9);
    expect(vec3Normalize(out, { x: 3, y: 4, z: 0 })).toBe(true);
    expect(out.x).toBeCloseTo(0.6);
    expect(out.y).toBeCloseTo(0.8);
    expect(out.z).toBeCloseTo(0);
    expect(vec3Normalize(out, { x: 0, y: 0, z: 0 })).toBe(false);
    expect(out).toEqual({ x: 0.6, y: 0.8, z: 0 });
  });

  it('lerp, set, copy, zero', () => {
    const out = createVec3();
    vec3Lerp(out, { x: 0, y: 0, z: 0 }, { x: 10, y: 20, z: 30 }, 0.5);
    expect(out).toEqual({ x: 5, y: 10, z: 15 });
    vec3Set(out, 1, 2, 3);
    expect(out).toEqual({ x: 1, y: 2, z: 3 });
    vec3Copy(out, { x: 7, y: 8, z: 9 });
    expect(out).toEqual({ x: 7, y: 8, z: 9 });
    vec3Zero(out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('alias-safety', () => {
    const v = createVec3(1, 2, 3);
    vec3Add(v, v, v);
    expect(v).toEqual({ x: 2, y: 4, z: 6 });
    vec3Scale(v, v, 2);
    expect(v).toEqual({ x: 4, y: 8, z: 12 });
    vec3Cross(v, { x: 1, y: 0, z: 0 }, v);
    // cross((1,0,0), (4,8,12)) = (0*12-0*8, 0*4-1*12, 1*8-0*4) = (0,-12,8)
    expect(v).toEqual({ x: 0, y: -12, z: 8 });
    const src = createVec3(3, 4, 0);
    expect(vec3Normalize(src, src)).toBe(true);
    expect(src.x).toBeCloseTo(0.6);
    expect(src.y).toBeCloseTo(0.8);
  });

  describe('computeLeadTarget', () => {
    it('zero or negative speed copies targetPos into a distinct out', () => {
      const out = createVec3(9, 9, 9);
      const target = createVec3(10, 20, 30);
      computeLeadTarget(out, target, createVec3(1, 2, 3), createVec3(0, 0, 0), 0);
      expect(out).toEqual({ x: 10, y: 20, z: 30 });
      computeLeadTarget(out, target, createVec3(1, 2, 3), createVec3(0, 0, 0), -5);
      expect(out).toEqual({ x: 10, y: 20, z: 30 });
      expect(target).toEqual({ x: 10, y: 20, z: 30 });
    });

    it('stationary target returns targetPos', () => {
      const out = createVec3(9, 9, 9);
      computeLeadTarget(out, createVec3(3, 4, 5), createVec3(0, 0, 0), createVec3(0, 0, 0), 10);
      expect(out).toEqual({ x: 3, y: 4, z: 5 });
    });

    it('moving target is led by distance / speed', () => {
      const out = createVec3(9, 9, 9);
      // distance 10, speed 10 -> lead time 1s, velocity (0,10,0)
      computeLeadTarget(out, createVec3(10, 0, 0), createVec3(0, 10, 0), createVec3(0, 0, 0), 10);
      expect(out).toEqual({ x: 10, y: 10, z: 0 });
      // distance 5 (3-4-5), speed 5 -> lead time 1s
      computeLeadTarget(out, createVec3(3, 4, 0), createVec3(1, -2, 3), createVec3(0, 0, 0), 5);
      expect(out).toEqual({ x: 4, y: 2, z: 3 });
      // source offset: distance 10 from (5,0,0) to (15,0,0), speed 20 -> 0.5s
      computeLeadTarget(out, createVec3(15, 0, 0), createVec3(0, 20, 0), createVec3(5, 0, 0), 20);
      expect(out).toEqual({ x: 15, y: 10, z: 0 });
    });

    it('distinct out is overwritten and inputs are unchanged', () => {
      const out = createVec3(-1, -1, -1);
      const targetPos = createVec3(10, 0, 0);
      const targetVel = createVec3(0, 10, 0);
      const sourcePos = createVec3(0, 0, 0);
      computeLeadTarget(out, targetPos, targetVel, sourcePos, 10);
      expect(out).toEqual({ x: 10, y: 10, z: 0 });
      expect(targetPos).toEqual({ x: 10, y: 0, z: 0 });
      expect(targetVel).toEqual({ x: 0, y: 10, z: 0 });
      expect(sourcePos).toEqual({ x: 0, y: 0, z: 0 });
    });
  });
});
