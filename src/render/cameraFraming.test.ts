import { describe, expect, it } from 'vitest';
import { BASE_FOV_DEGREES, REFERENCE_ASPECT, verticalFovForAspect } from './cameraFraming';

describe('constants', () => {
  it('exposes the plan values', () => {
    expect(BASE_FOV_DEGREES).toBe(75);
    expect(REFERENCE_ASPECT).toBe(16 / 9);
  });
});

describe('verticalFovForAspect', () => {
  it('returns exactly 75 at or below the reference aspect', () => {
    for (const aspect of [9 / 16, 3 / 4, 1, 16 / 10, 16 / 9]) {
      expect(verticalFovForAspect(aspect)).toBe(75);
    }
  });

  it('shrinks the FOV on wide aspects', () => {
    expect(verticalFovForAspect(2.0)).toBeCloseTo(68.6, 1);
    expect(verticalFovForAspect(21 / 9)).toBeCloseTo(60.6, 1);
    expect(verticalFovForAspect(3440 / 1440)).toBeCloseTo(59.5, 1);
    expect(verticalFovForAspect(32 / 9)).toBeCloseTo(42.0, 1);
  });

  it('keeps the horizontal FOV invariant above the reference aspect', () => {
    const expected = Math.tan((BASE_FOV_DEGREES * Math.PI) / 360) * REFERENCE_ASPECT;
    for (const aspect of [2, 21 / 9, 2.5, 32 / 9]) {
      const actual = Math.tan((verticalFovForAspect(aspect) * Math.PI) / 360) * aspect;
      expect(Math.abs(actual - expected)).toBeLessThan(1e-10);
      expect(actual).toBeCloseTo(expected, 10);
    }
  });

  it('is strictly decreasing as aspect increases', () => {
    let previous = Infinity;
    for (let aspect = 16 / 9 + 0.1; aspect <= 4; aspect += 0.1) {
      const value = verticalFovForAspect(aspect);
      expect(value).toBeLessThan(previous);
      previous = value;
    }
  });

  it('is continuous at the reference boundary', () => {
    expect(verticalFovForAspect(16 / 9 + 1e-6)).toBeCloseTo(75, 0);
    expect(Math.abs(verticalFovForAspect(16 / 9 + 1e-6) - 75)).toBeLessThan(0.1);
  });

  it('returns 75 for invalid inputs', () => {
    expect(verticalFovForAspect(0)).toBe(75);
    expect(verticalFovForAspect(-1)).toBe(75);
    expect(verticalFovForAspect(NaN)).toBe(75);
  });
});
