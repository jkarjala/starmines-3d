import { describe, expect, it } from 'vitest';
import { OFFSCREEN_EDGE_FRACTION, projectOffscreen } from './offscreen';
import type { OffscreenProjection, OffscreenVec3 } from './offscreen';

const ORIGIN: OffscreenVec3 = { x: 0, y: 0, z: 0 };
const RIGHT: OffscreenVec3 = { x: 1, y: 0, z: 0 };
const UP: OffscreenVec3 = { x: 0, y: 1, z: 0 };
const FORWARD: OffscreenVec3 = { x: 0, y: 0, z: 1 };

function project(target: OffscreenVec3, tanHalfFovY = 1, aspect = 1, cameraPosition: OffscreenVec3 = ORIGIN): OffscreenProjection {
  const out: OffscreenProjection = { visible: false, ndcX: 0, ndcY: 0 };
  projectOffscreen(target, cameraPosition, RIGHT, UP, FORWARD, tanHalfFovY, aspect, out);
  return out;
}

describe('OFFSCREEN_EDGE_FRACTION', () => {
  it('is 0.92', () => {
    expect(OFFSCREEN_EDGE_FRACTION).toBe(0.92);
  });
});

describe('projectOffscreen on-screen', () => {
  it('hides a front-centre target', () => {
    expect(project({ x: 0, y: 0, z: 10 }).visible).toBe(false);
  });

  it('hides targets exactly on the frustum edge', () => {
    expect(project({ x: 10, y: 0, z: 10 }).visible).toBe(false);
    expect(project({ x: 0, y: 10, z: 10 }).visible).toBe(false);
    expect(project({ x: -10, y: -10, z: 10 }).visible).toBe(false);
  });

  it('respects cameraPosition', () => {
    expect(project({ x: 10, y: 0, z: 10 }, 1, 1, { x: 10, y: 0, z: 0 }).visible).toBe(false);
  });
});

describe('projectOffscreen front off-screen', () => {
  it('clamps a front-left target to the left edge', () => {
    const result = project({ x: -20, y: 0, z: 10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(-0.92, 12);
    expect(result.ndcY).toBe(0);
  });

  it('clamps a front-right target to the right edge', () => {
    const result = project({ x: 20, y: 0, z: 10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBe(0);
  });

  it('clamps a target above to the top edge', () => {
    const result = project({ x: 0, y: 20, z: 10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBe(0);
    expect(result.ndcY).toBeCloseTo(0.92, 12);
  });

  it('clamps a target below to the bottom edge', () => {
    const result = project({ x: 0, y: -20, z: 10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBe(0);
    expect(result.ndcY).toBeCloseTo(-0.92, 12);
  });

  it('scales a diagonal uniformly instead of bunching into the corner', () => {
    const result = project({ x: 20, y: 10, z: 10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBeCloseTo(0.46, 12);

    const vertical = project({ x: 10, y: 20, z: 10 });
    expect(vertical.ndcX).toBeCloseTo(0.46, 12);
    expect(vertical.ndcY).toBeCloseTo(0.92, 12);
  });

  it('reaches the corner only for a true diagonal', () => {
    const result = project({ x: 20, y: 20, z: 10 });
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBeCloseTo(0.92, 12);
  });

  it('produces finite values for depth just above 0', () => {
    const result = project({ x: 1, y: 0, z: 1e-9 });
    expect(result.visible).toBe(true);
    expect(Number.isFinite(result.ndcX)).toBe(true);
    expect(Number.isFinite(result.ndcY)).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBe(0);
  });

  it('handles a target exactly in the camera plane', () => {
    const result = project({ x: 10, y: 0, z: 0 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBe(0);
  });
});

describe('projectOffscreen behind the camera', () => {
  it('flips a behind-right target to the left edge', () => {
    const result = project({ x: 20, y: 0, z: -10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(-0.92, 12);
    expect(result.ndcY).toBe(0);
  });

  it('flips a behind-left target to the right edge', () => {
    const result = project({ x: -20, y: 0, z: -10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
    expect(result.ndcY).toBe(0);
  });

  it('flips a behind-above target to the bottom edge', () => {
    const result = project({ x: 0, y: 20, z: -10 });
    expect(result.visible).toBe(true);
    expect(result.ndcY).toBeCloseTo(-0.92, 12);
  });

  it('defaults a target directly behind to straight down', () => {
    const result = project({ x: 0, y: 0, z: -10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBe(0);
    expect(result.ndcY).toBe(-0.92);
  });

  it('defaults a target at the camera position to straight down', () => {
    const result = project({ x: 0, y: 0, z: 0 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBe(0);
    expect(result.ndcY).toBe(-0.92);
  });

  it('places a behind target with a small offset on the edge ring', () => {
    const result = project({ x: 1, y: 0, z: -10 });
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(-0.92, 12);
    expect(result.ndcY).toBe(0);
  });
});

describe('projectOffscreen aspect', () => {
  it('widens the horizontal NDC denominator', () => {
    expect(project({ x: 15, y: 0, z: 10 }, 1, 2).visible).toBe(false);
    expect(project({ x: 15, y: 0, z: 10 }, 1, 1).visible).toBe(true);
    const result = project({ x: 30, y: 0, z: 10 }, 1, 2);
    expect(result.visible).toBe(true);
    expect(result.ndcX).toBeCloseTo(0.92, 12);
  });

  it('does not change the vertical denominator', () => {
    const result = project({ x: 0, y: 20, z: 10 }, 1, 2);
    expect(result.visible).toBe(true);
    expect(result.ndcY).toBeCloseTo(0.92, 12);
  });
});

describe('projectOffscreen invalid input', () => {
  it('hides for non-positive or non-finite tanHalfFovY', () => {
    for (const tanHalfFovY of [0, -1, NaN, Infinity]) {
      expect(project({ x: 20, y: 0, z: 10 }, tanHalfFovY).visible).toBe(false);
    }
  });

  it('hides for non-positive or non-finite aspect', () => {
    for (const aspect of [0, -1, NaN, Infinity]) {
      expect(project({ x: 20, y: 0, z: 10 }, 1, aspect).visible).toBe(false);
    }
  });

  it('hides for non-finite target or camera position', () => {
    expect(project({ x: NaN, y: 0, z: 10 }).visible).toBe(false);
    expect(project({ x: 20, y: 0, z: 10 }, 1, 1, { x: Infinity, y: 0, z: 0 }).visible).toBe(false);
  });
});
