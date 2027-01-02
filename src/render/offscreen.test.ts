import { describe, expect, it } from 'vitest';
import { OFFSCREEN_EDGE_FRACTION, projectOffscreen, projectToNdc, segmentHitsCore } from './offscreen';
import type { OffscreenNdc, OffscreenProjection, OffscreenVec3 } from './offscreen';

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

function projectNdc(
  target: OffscreenVec3,
  tanHalfFovY = 1,
  aspect = 1,
  cameraPosition: OffscreenVec3 = ORIGIN,
): { ok: boolean; out: OffscreenNdc } {
  const out: OffscreenNdc = { ndcX: 0, ndcY: 0 };
  const ok = projectToNdc(target, cameraPosition, RIGHT, UP, FORWARD, tanHalfFovY, aspect, out);
  return { ok, out };
}

describe('projectToNdc front targets', () => {
  it('returns unclamped front-centre values', () => {
    const { ok, out } = projectNdc({ x: 10, y: 5, z: 10 });
    expect(ok).toBe(true);
    expect(out.ndcX).toBeCloseTo(1, 12);
    expect(out.ndcY).toBeCloseTo(0.5, 12);
  });

  it('returns zero for a target on the camera axis', () => {
    const { ok, out } = projectNdc({ x: 0, y: 0, z: 10 });
    expect(ok).toBe(true);
    expect(out.ndcX).toBe(0);
    expect(out.ndcY).toBe(0);
  });

  it('respects cameraPosition', () => {
    const { ok, out } = projectNdc({ x: 10, y: 0, z: 10 }, 1, 1, { x: 10, y: 0, z: 0 });
    expect(ok).toBe(true);
    expect(out.ndcX).toBeCloseTo(0, 12);
    expect(out.ndcY).toBeCloseTo(0, 12);
  });

  it('widens only the horizontal denominator with aspect', () => {
    const { ok, out } = projectNdc({ x: 10, y: 5, z: 10 }, 1, 2);
    expect(ok).toBe(true);
    expect(out.ndcX).toBeCloseTo(0.5, 12);
    expect(out.ndcY).toBeCloseTo(0.5, 12);
  });

  it('does not clamp off-screen values', () => {
    const { ok, out } = projectNdc({ x: 30, y: 20, z: 10 });
    expect(ok).toBe(true);
    expect(out.ndcX).toBeCloseTo(3, 12);
    expect(out.ndcY).toBeCloseTo(2, 12);
  });
});

describe('projectToNdc depth', () => {
  it('returns false for depth <= 0 and leaves out untouched', () => {
    for (const target of [{ x: 0, y: 0, z: -10 }, { x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }]) {
      const out: OffscreenNdc = { ndcX: 42, ndcY: -42 };
      expect(projectToNdc(target, ORIGIN, RIGHT, UP, FORWARD, 1, 1, out)).toBe(false);
      expect(out.ndcX).toBe(42);
      expect(out.ndcY).toBe(-42);
    }
  });

  it('returns finite values for depth just above 0', () => {
    const { ok, out } = projectNdc({ x: 1, y: 0, z: 1e-9 });
    expect(ok).toBe(true);
    expect(Number.isFinite(out.ndcX)).toBe(true);
    expect(Number.isFinite(out.ndcY)).toBe(true);
    expect(out.ndcX).toBeGreaterThan(9e8);
    expect(out.ndcY).toBe(0);
  });

  it('returns zero for a tiny-depth target on the camera axis', () => {
    const { ok, out } = projectNdc({ x: 0, y: 0, z: 1e-9 });
    expect(ok).toBe(true);
    expect(out.ndcX).toBe(0);
    expect(out.ndcY).toBe(0);
  });
});

describe('projectToNdc invalid input', () => {
  it('returns false for non-positive or non-finite tanHalfFovY', () => {
    for (const tanHalfFovY of [0, -1, NaN, Infinity]) {
      expect(projectNdc({ x: 20, y: 0, z: 10 }, tanHalfFovY).ok).toBe(false);
    }
  });

  it('returns false for non-positive or non-finite aspect', () => {
    for (const aspect of [0, -1, NaN, Infinity]) {
      expect(projectNdc({ x: 20, y: 0, z: 10 }, 1, aspect).ok).toBe(false);
    }
  });

  it('returns false for non-finite target or camera position', () => {
    expect(projectNdc({ x: NaN, y: 0, z: 10 }).ok).toBe(false);
    expect(projectNdc({ x: 20, y: 0, z: 10 }, 1, 1, { x: Infinity, y: 0, z: 0 }).ok).toBe(false);
  });

  it('returns false for non-finite basis vectors', () => {
    const out: OffscreenNdc = { ndcX: 0, ndcY: 0 };
    expect(projectToNdc({ x: 0, y: 0, z: 10 }, ORIGIN, { x: NaN, y: 0, z: 0 }, UP, FORWARD, 1, 1, out)).toBe(false);
    expect(projectToNdc({ x: 0, y: 0, z: 10 }, ORIGIN, RIGHT, { x: 0, y: Infinity, z: 0 }, FORWARD, 1, 1, out)).toBe(false);
    expect(projectToNdc({ x: 0, y: 0, z: 10 }, ORIGIN, RIGHT, UP, { x: 0, y: 0, z: NaN }, 1, 1, out)).toBe(false);
  });
});

const CORE_HALF: OffscreenVec3 = { x: 10, y: 10, z: 10 };

describe('segmentHitsCore', () => {
  it('misses a segment parallel and outside a slab', () => {
    expect(segmentHitsCore({ x: 20, y: 0, z: -20 }, { x: 20, y: 0, z: 20 }, CORE_HALF)).toBe(false);
    expect(segmentHitsCore({ x: 20, y: 20, z: -20 }, { x: 20, y: 20, z: 20 }, CORE_HALF)).toBe(false);
  });

  it('hits a segment through the box', () => {
    expect(segmentHitsCore({ x: 0, y: 0, z: -20 }, { x: 0, y: 0, z: 20 }, CORE_HALF)).toBe(true);
    expect(segmentHitsCore({ x: -20, y: -20, z: -20 }, { x: 20, y: 20, z: 20 }, CORE_HALF)).toBe(true);
  });

  it('hits when either endpoint is inside the box', () => {
    expect(segmentHitsCore({ x: 0, y: 0, z: 0 }, { x: 30, y: 0, z: 0 }, CORE_HALF)).toBe(true);
    expect(segmentHitsCore({ x: 30, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, CORE_HALF)).toBe(true);
    expect(segmentHitsCore({ x: 0, y: 0, z: 0 }, { x: 5, y: 5, z: 5 }, CORE_HALF)).toBe(true);
  });

  it('misses when parallel inside one slab but outside another', () => {
    expect(segmentHitsCore({ x: 0, y: 20, z: -20 }, { x: 0, y: 20, z: 20 }, CORE_HALF)).toBe(false);
    expect(segmentHitsCore({ x: 20, y: 0, z: -20 }, { x: 20, y: 0, z: 20 }, CORE_HALF)).toBe(false);
  });

  it('hits a segment grazing a face', () => {
    expect(segmentHitsCore({ x: 10, y: 0, z: -20 }, { x: 10, y: 0, z: 20 }, CORE_HALF)).toBe(true);
    expect(segmentHitsCore({ x: 0, y: 10, z: -20 }, { x: 0, y: 10, z: 20 }, CORE_HALF)).toBe(true);
  });

  it('hits a segment grazing an edge', () => {
    expect(segmentHitsCore({ x: 10, y: 10, z: -20 }, { x: 10, y: 10, z: 20 }, CORE_HALF)).toBe(true);
    expect(segmentHitsCore({ x: -20, y: -10, z: 10 }, { x: 20, y: -10, z: 10 }, CORE_HALF)).toBe(true);
  });

  it('misses a diagonal whose slab intervals do not overlap', () => {
    // Line x + y = 22 passes just outside the (10, 10) corner: it is
    // inside the x slab only while outside the y slab, and vice versa.
    expect(segmentHitsCore({ x: -20, y: 42, z: 0 }, { x: 42, y: -20, z: 0 }, CORE_HALF)).toBe(false);
  });
});
