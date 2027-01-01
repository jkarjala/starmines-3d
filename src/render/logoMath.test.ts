import { describe, expect, it } from 'vitest';
import {
  LOGO_EXTRUDE_DEPTH_FRACTION,
  LOGO_FLY_DURATION,
  LOGO_FLY_STAGGER,
  LOGO_LETTER_HEIGHT_FRACTION,
  LOGO_PLANE_DISTANCE,
  LOGO_TARGET_WIDTH_FRACTION,
  computeLogoLayout,
  easeOutCubic,
  letterFlyY,
  letterProgress,
} from './logoMath';

describe('constants', () => {
  it('exposes the plan values', () => {
    expect(LOGO_LETTER_HEIGHT_FRACTION).toBe(0.2);
    expect(LOGO_TARGET_WIDTH_FRACTION).toBe(0.9);
    expect(LOGO_FLY_DURATION).toBe(0.85);
    expect(LOGO_FLY_STAGGER).toBe(0.07);
    expect(LOGO_PLANE_DISTANCE).toBe(12);
    expect(LOGO_EXTRUDE_DEPTH_FRACTION).toBe(0.12);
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
  const stagger = 0.07;

  it('is 0 before its stagger delay', () => {
    expect(letterProgress(0, 1, duration, stagger)).toBeCloseTo(0);
    expect(letterProgress(stagger - 0.01, 1, duration, stagger)).toBeCloseTo(0);
    expect(letterProgress(-1, 0, duration, stagger)).toBeCloseTo(0);
  });

  it('is 1 at index * stagger + duration and stays clamped after', () => {
    expect(letterProgress(1 * stagger + duration, 1, duration, stagger)).toBeCloseTo(1);
    expect(letterProgress(3 * stagger + duration, 3, duration, stagger)).toBeCloseTo(1);
    expect(letterProgress(10, 1, duration, stagger)).toBeCloseTo(1);
  });

  it('starts later letters later', () => {
    expect(letterProgress(stagger, 1, duration, stagger)).toBeCloseTo(0);
    expect(letterProgress(stagger, 0, duration, stagger)).toBeGreaterThan(0);
    expect(letterProgress(stagger, 0, duration, stagger)).toBeCloseTo(stagger / duration);
    expect(letterProgress(0.1, 2, duration, stagger)).toBeLessThan(
      letterProgress(0.1, 1, duration, stagger),
    );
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
