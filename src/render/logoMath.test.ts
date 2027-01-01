import { describe, expect, it } from 'vitest';
import {
  LOGO_ANCHOR_Y,
  LOGO_CORE_HALF,
  LOGO_CUBE_FIT_FRACTION,
  LOGO_FLY_DURATION,
  LOGO_FLY_START_DEPTH,
  LOGO_LETTER_HEIGHT_FRACTION,
  LOGO_PAUSE_WIDTH_FRACTION,
  LOGO_PLANE_DISTANCE,
  LOGO_SETTLE_DURATION,
  LOGO_TARGET_WIDTH_FRACTION,
  apparentToLogoLocal,
  computeLogoLanding,
  computeLogoLayout,
  easeOutCubic,
  letterFlyDepth,
  letterFlyY,
  letterProgress,
  logoTextTopFraction,
  pausedLogoLanding,
  projectPointToLogoPlane,
  settlePulse,
} from './logoMath';

describe('constants', () => {
  it('exposes the plan values', () => {
    expect(LOGO_LETTER_HEIGHT_FRACTION).toBe(0.2);
    expect(LOGO_TARGET_WIDTH_FRACTION).toBe(0.9);
    expect(LOGO_PAUSE_WIDTH_FRACTION).toBe(0.75);
    expect(LOGO_FLY_DURATION).toBe(0.85);
    expect(LOGO_FLY_START_DEPTH).toBe(5);
    expect(LOGO_PLANE_DISTANCE).toBe(12);
    expect(LOGO_CORE_HALF).toBe(10);
    expect(LOGO_CUBE_FIT_FRACTION).toBe(0.8);
    // Midway between SCORE top (3.4 + 2.2/2 = 4.5) and cube top (10).
    expect(LOGO_ANCHOR_Y).toBeCloseTo(7.25);
  });
});

describe('easeOutCubic', () => {
  it('maps endpoints to endpoints', () => {
    expect(easeOutCubic(0)).toBeCloseTo(0);
    expect(easeOutCubic(1)).toBeCloseTo(1);
  });

  it('gives 0.875 at the midpoint', () => {
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
  });

  it('is monotonic increasing', () => {
    let previous = -Infinity;
    for (let i = 0; i <= 20; i++) {
      const value = easeOutCubic(i / 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('clamps inputs below 0 and above 1', () => {
    expect(easeOutCubic(-1)).toBeCloseTo(0);
    expect(easeOutCubic(-0.001)).toBeCloseTo(0);
    expect(easeOutCubic(1.001)).toBeCloseTo(1);
    expect(easeOutCubic(2)).toBeCloseTo(1);
  });
});

describe('letterProgress', () => {
  const duration = 0.85;

  it('is 0 at and before the start', () => {
    expect(letterProgress(0, duration)).toBeCloseTo(0);
    expect(letterProgress(-1, duration)).toBeCloseTo(0);
  });

  it('is 1 at duration and stays clamped after', () => {
    expect(letterProgress(duration, duration)).toBeCloseTo(1);
    expect(letterProgress(10, duration)).toBeCloseTo(1);
  });

  it('is shared by all letters (no per-letter delay)', () => {
    expect(letterProgress(0.1, duration)).toBeCloseTo(0.1 / duration);
    expect(letterProgress(0.5, duration)).toBeGreaterThan(letterProgress(0.1, duration));
  });
});

describe('settlePulse', () => {
  it('is 1 at age 0 and 0 for negative ages', () => {
    expect(LOGO_SETTLE_DURATION).toBe(0.45);
    expect(settlePulse(0)).toBeCloseTo(1);
    expect(settlePulse(-1)).toBeCloseTo(0);
    expect(settlePulse(-0.001)).toBeCloseTo(0);
  });

  it('is ~0.05 one settle duration after landing', () => {
    expect(settlePulse(LOGO_SETTLE_DURATION)).toBeCloseTo(0.05);
    expect(settlePulse(LOGO_SETTLE_DURATION)).toBeCloseTo(Math.exp(-3));
  });

  it('is monotonic decreasing and never negative', () => {
    let previous = Infinity;
    for (let i = 0; i <= 20; i++) {
      const value = settlePulse((i / 20) * 2 * LOGO_SETTLE_DURATION);
      expect(value).toBeLessThanOrEqual(previous);
      expect(value).toBeGreaterThanOrEqual(0);
      previous = value;
    }
  });
});

describe('computeLogoLayout', () => {
  it('wide: spans exactly the target width with equal inter-letter gaps', () => {
    const aspect = 16 / 9;
    const visibleHeight = 10;
    const target = 0.9 * visibleHeight * aspect;
    const advances = [1, 1, 1, 1];
    const layout = computeLogoLayout({ aspect, visibleHeight, advances, letterHeight: 2 });

    expect(layout.scale).toBeCloseTo(1);
    expect(layout.positions).toHaveLength(advances.length);
    expect(layout.positions[0]).toBeCloseTo(-target / 2);
    expect(layout.positions[advances.length - 1]! + advances[advances.length - 1]!).toBeCloseTo(
      target / 2,
    );

    const gaps: number[] = [];
    for (let i = 0; i < advances.length - 1; i++) {
      gaps.push(layout.positions[i + 1]! - (layout.positions[i]! + advances[i]!));
    }
    for (const gap of gaps) {
      expect(gap).toBeCloseTo(gaps[0]!);
      expect(gap).toBeCloseTo((target - 4) / 3);
    }
  });

  it('honours an explicit targetWidthFraction', () => {
    const layout = computeLogoLayout({
      aspect: 1,
      visibleHeight: 10,
      advances: [1, 1],
      letterHeight: 2,
      targetWidthFraction: 0.5,
    });
    expect(layout.positions[0]).toBeCloseTo(-2.5);
    expect(layout.positions[1]! + 1).toBeCloseTo(2.5);
  });

  it('honours an absolute targetWidth over the fraction', () => {
    const layout = computeLogoLayout({
      aspect: 16 / 9,
      visibleHeight: 10,
      advances: [4, 4, 4],
      letterHeight: 2,
      targetWidthFraction: 0.9,
      targetWidth: 6,
    });
    expect(layout.scale).toBeCloseTo(0.5);
    expect(layout.positions[0]).toBeCloseTo(-3);
    expect(layout.positions[2]! + 4 * layout.scale).toBeCloseTo(3);
  });

  it('narrow: scales down and still spans exactly the target width', () => {
    const aspect = 1;
    const visibleHeight = 10;
    const target = 0.9 * visibleHeight * aspect;
    const advances = [3, 2, 4, 1];
    const layout = computeLogoLayout({ aspect, visibleHeight, advances, letterHeight: 2 });

    expect(layout.scale).toBeLessThan(1);
    expect(layout.scale).toBeCloseTo(target / 10);
    expect(layout.positions).toHaveLength(advances.length);
    expect(layout.positions[0]).toBeCloseTo(-target / 2);
    expect(layout.positions[advances.length - 1]! + advances[advances.length - 1]! * layout.scale).toBeCloseTo(
      target / 2,
    );
    // Internal proportions preserved.
    expect(layout.positions[1]! - layout.positions[0]!).toBeCloseTo(advances[0]! * layout.scale);
    expect(layout.positions[2]! - layout.positions[1]!).toBeCloseTo(advances[1]! * layout.scale);
  });

  it('exact-fit: scale 1 with cumulative positions and no extra spacing', () => {
    const advances = [3, 2, 4];
    const layout = computeLogoLayout({
      aspect: 1,
      visibleHeight: 10,
      advances,
      letterHeight: 2,
    });
    expect(layout.scale).toBeCloseTo(1);
    expect(layout.positions[0]).toBeCloseTo(-4.5);
    expect(layout.positions[1]).toBeCloseTo(-1.5);
    expect(layout.positions[2]).toBeCloseTo(0.5);
    expect(layout.positions[2]! + advances[2]!).toBeCloseTo(4.5);
    for (let i = 0; i < advances.length - 1; i++) {
      expect(layout.positions[i + 1]! - (layout.positions[i]! + advances[i]!)).toBeCloseTo(0);
    }
  });

  it('handles a single advance without dividing by zero', () => {
    const centred = computeLogoLayout({
      aspect: 1,
      visibleHeight: 10,
      advances: [2],
      letterHeight: 2,
    });
    expect(centred.scale).toBeCloseTo(1);
    expect(centred.positions).toHaveLength(1);
    expect(centred.positions[0]).toBeCloseTo(-1);

    const scaled = computeLogoLayout({
      aspect: 1,
      visibleHeight: 10,
      advances: [20],
      letterHeight: 2,
    });
    expect(scaled.scale).toBeCloseTo(9 / 20);
    expect(scaled.positions[0]).toBeCloseTo(-4.5);
  });

  it('returns a fresh positions array each call', () => {
    const input = { aspect: 1, visibleHeight: 10, advances: [1, 1], letterHeight: 2 };
    const first = computeLogoLayout(input);
    const second = computeLogoLayout(input);
    expect(first.positions).not.toBe(second.positions);
    expect(first.positions).toEqual(second.positions);
  });
});

describe('projectPointToLogoPlane', () => {
  it('scales a point at the plane distance unchanged', () => {
    expect(projectPointToLogoPlane(3, 2, -12, 12)).toEqual({ x: 3, y: 2 });
  });

  it('scales a farther point toward the axis', () => {
    expect(projectPointToLogoPlane(6, -4, -24, 12)).toEqual({ x: 3, y: -2 });
  });

  it('returns null for points behind or on the camera plane', () => {
    expect(projectPointToLogoPlane(0, 0, 5, 12)).toBeNull();
    expect(projectPointToLogoPlane(0, 0, 0, 12)).toBeNull();
  });
});

describe('computeLogoLanding', () => {
  const fallbackWidth = 9;

  it('centres on the anchor and spans 80% of the projected face width', () => {
    const landing = computeLogoLanding(
      { x: 1, y: 2 },
      { x: -4, y: 2 },
      { x: 6, y: 2 },
      20,
      10,
      fallbackWidth,
    );
    expect(landing).toEqual({ centerX: 1, centerY: 2, targetWidth: 0.8 * 10 });
  });

  it('falls back when any projected point is missing', () => {
    expect(computeLogoLanding(null, { x: -4, y: 0 }, { x: 4, y: 0 }, 20, 10, fallbackWidth)).toEqual({
      centerX: 0,
      centerY: 0,
      targetWidth: fallbackWidth,
    });
  });

  it('falls back when the anchor is outside the visible area', () => {
    expect(computeLogoLanding({ x: 11, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, 20, 10, fallbackWidth)).toEqual({
      centerX: 0,
      centerY: 0,
      targetWidth: fallbackWidth,
    });
    expect(computeLogoLanding({ x: 0, y: 6 }, { x: -4, y: 0 }, { x: 4, y: 0 }, 20, 10, fallbackWidth)).toEqual({
      centerX: 0,
      centerY: 0,
      targetWidth: fallbackWidth,
    });
  });

  it('falls back when the projected face has no width', () => {
    expect(computeLogoLanding({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 0 }, 20, 10, fallbackWidth)).toEqual({
      centerX: 0,
      centerY: 0,
      targetWidth: fallbackWidth,
    });
  });
});

describe('pausedLogoLanding', () => {
  it('is screen-centred at 0.75 of the visible width', () => {
    expect(pausedLogoLanding(20)).toEqual({ centerX: 0, centerY: 0, targetWidth: 15 });
  });

  it('differs from the 0.9 animated fallback', () => {
    expect(pausedLogoLanding(20).targetWidth).not.toBe(0.9 * 20);
    expect(pausedLogoLanding(20).targetWidth).not.toBe(LOGO_TARGET_WIDTH_FRACTION * 20);
    expect(LOGO_PAUSE_WIDTH_FRACTION).toBe(0.75);
  });
});

describe('letterFlyY', () => {
  it('starts one letter-height below the viewport bottom and ends at landY', () => {
    expect(letterFlyY(0, 10, 2)).toBeCloseTo(-(10 / 2 + 2));
    expect(letterFlyY(1, 10, 2)).toBeCloseTo(0);
    // Baseline landing: every letter shares the same landY (its baseline).
    expect(letterFlyY(0, 10, 2, -1.3)).toBeCloseTo(-1.3 - (10 / 2 + 2));
    expect(letterFlyY(1, 10, 2, -1.3)).toBeCloseTo(-1.3);
  });

  it('is monotonic increasing', () => {
    let previous = -Infinity;
    for (let i = 0; i <= 20; i++) {
      const value = letterFlyY(i / 20, 10, 2);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });
});

describe('letterFlyDepth', () => {
  it('starts at LOGO_FLY_START_DEPTH and ends at LOGO_PLANE_DISTANCE', () => {
    expect(letterFlyDepth(0)).toBeCloseTo(5);
    expect(letterFlyDepth(1)).toBeCloseTo(12);
  });

  it('eases through the midpoint', () => {
    expect(letterFlyDepth(0.5)).toBeCloseTo(5 + 7 * 0.875);
    expect(letterFlyDepth(0.5)).toBeCloseTo(11.125);
  });

  it('is monotonic increasing over 0..1', () => {
    let previous = -Infinity;
    for (let i = 0; i <= 20; i++) {
      const value = letterFlyDepth(i / 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('clamps inputs below 0 and above 1', () => {
    expect(letterFlyDepth(-1)).toBeCloseTo(5);
    expect(letterFlyDepth(-0.001)).toBeCloseTo(5);
    expect(letterFlyDepth(1.001)).toBeCloseTo(12);
    expect(letterFlyDepth(2)).toBeCloseTo(12);
  });

  it('honours custom start and end depths', () => {
    expect(letterFlyDepth(0, 2, 10)).toBeCloseTo(2);
    expect(letterFlyDepth(1, 2, 10)).toBeCloseTo(10);
    expect(letterFlyDepth(0.5, 2, 10)).toBeCloseTo(2 + 8 * 0.875);
  });
});

describe('apparentToLogoLocal', () => {
  it('returns (x, y, 0) unchanged at the plane distance', () => {
    const out = { x: 0, y: 0, z: 0 };
    const result = apparentToLogoLocal(3, -2, 12, 12, out);
    expect(result).toEqual({ x: 3, y: -2, z: 0 });
  });

  it('returns (x, y, 0) unchanged at the plane distance with a non-zero centerX', () => {
    const out = { x: 0, y: 0, z: 0 };
    const result = apparentToLogoLocal(4, -2, 12, 12, out, 2);
    expect(result).toEqual({ x: 4, y: -2, z: 0 });
  });

  it('keeps x uncompressed and back-projects y at the start depth', () => {
    const out = { x: 0, y: 0, z: 0 };
    const result = apparentToLogoLocal(3, -2, 5, 12, out);
    expect(result.x).toBeCloseTo(3);
    expect(result.y).toBeCloseTo((-2 * 5) / 12);
    expect(result.z).toBeCloseTo(7);
  });

  it('pins the landing centre and leaves offsets from it uncompressed', () => {
    const out = { x: 0, y: 0, z: 0 };
    // A point at the centre has its local x back-projected, so its
    // screen position stays fixed.
    apparentToLogoLocal(2, 0, 5, 12, out, 2);
    expect(out.x).toBeCloseTo((2 * 5) / 12);
    expect(out.z).toBeCloseTo(7);
    // An offset from the centre is used uncompressed, so it magnifies
    // by planeDistance / depth (2.4x) on screen.
    const result = apparentToLogoLocal(4, 0, 5, 12, out, 2);
    expect(result.x).toBeCloseTo((2 * 5) / 12 + 2);
    expect(result.z).toBeCloseTo(7);
  });

  it('returns the same out object it was given', () => {
    const out = { x: 0, y: 0, z: 0 };
    expect(apparentToLogoLocal(1, 2, 5, 12, out)).toBe(out);
    expect(out).toEqual({ x: 1, y: (2 * 5) / 12, z: 7 });
  });

  it('keeps local x depth-independent, grows local y and falls local z to 0 at the plane', () => {
    const out = { x: 0, y: 0, z: 0 };
    let previousY = -Infinity;
    let previousZ = Infinity;
    for (let i = 0; i <= 20; i++) {
      const depth = 5 + (7 * i) / 20;
      apparentToLogoLocal(3, 2, depth, 12, out);
      expect(out.x).toBeCloseTo(3);
      expect(out.y).toBeGreaterThanOrEqual(previousY);
      expect(out.z).toBeLessThanOrEqual(previousZ);
      previousY = out.y;
      previousZ = out.z;
    }
    expect(out).toEqual({ x: 3, y: 2, z: 0 });
  });
});

describe('logoTextTopFraction', () => {
  it('returns 0.64 for a centred logo (below its bottom edge at 0.60)', () => {
    expect(logoTextTopFraction(0, 100)).toBeCloseTo(0.64);
  });

  it('returns 0.74 for a logo 10 units below centre', () => {
    expect(logoTextTopFraction(-10, 100)).toBeCloseTo(0.74);
  });

  it('returns 0.44 for a logo 20 units above centre', () => {
    expect(logoTextTopFraction(20, 100)).toBeCloseTo(0.44);
  });

  it('returns the centred fallback for non-positive visible height', () => {
    expect(logoTextTopFraction(0, 0)).toBeCloseTo(0.64);
    expect(logoTextTopFraction(0, -100)).toBeCloseTo(0.64);
  });
});
