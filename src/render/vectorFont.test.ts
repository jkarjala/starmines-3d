import { describe, expect, it } from 'vitest';
import { GLYPH_ADVANCE, GLYPH_HEIGHT, buildShipSegments, buildTextSegments } from './vectorFont';

const CHARSET = 'SCOREWAVHUL0123456789/';

describe('buildTextSegments', () => {
  it('produces at least one segment for every needed character', () => {
    for (const ch of CHARSET) {
      expect(buildTextSegments(ch, GLYPH_HEIGHT, GLYPH_ADVANCE).length, `char ${ch}`).toBeGreaterThanOrEqual(4);
    }
  });

  it('produces segments for full HUD lines', () => {
    expect(buildTextSegments('SCORE 100', GLYPH_HEIGHT, GLYPH_ADVANCE).length).toBeGreaterThan(0);
    expect(buildTextSegments('WAVE 12', GLYPH_HEIGHT, GLYPH_ADVANCE).length).toBeGreaterThan(0);
    expect(buildTextSegments('HULL 3/3', GLYPH_HEIGHT, GLYPH_ADVANCE).length).toBeGreaterThan(0);
  });

  it('keeps all coordinates finite and within the glyph bounds', () => {
    const segments = buildTextSegments('SCORE 100', GLYPH_HEIGHT, GLYPH_ADVANCE);
    expect(segments.length % 4).toBe(0);
    for (let i = 0; i < segments.length; i += 2) {
      const x = segments[i];
      const y = segments[i + 1];
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      // Vertically centered on y=0, spanning at most the glyph height.
      expect(Math.abs(y ?? 0)).toBeLessThanOrEqual(GLYPH_HEIGHT / 2 + 1e-9);
      // Horizontally centered: within half the total advance span.
      expect(Math.abs(x ?? 0)).toBeLessThanOrEqual(('SCORE 100'.length * GLYPH_ADVANCE) / 2 + 1e-9);
    }
  });

  it('centers a single glyph on the origin', () => {
    const segments = buildTextSegments('O', GLYPH_HEIGHT, GLYPH_ADVANCE);
    const xs = segments.filter((_, i) => i % 4 === 0 || i % 4 === 2);
    const ys = segments.filter((_, i) => i % 4 === 1 || i % 4 === 3);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs));
    expect(Math.min(...ys)).toBeCloseTo(-Math.max(...ys));
  });

  it('produces no segments for empty or unknown-only strings', () => {
    expect(buildTextSegments('', GLYPH_HEIGHT, GLYPH_ADVANCE)).toEqual([]);
    expect(buildTextSegments('??!', GLYPH_HEIGHT, GLYPH_ADVANCE)).toEqual([]);
    expect(buildTextSegments(' ', GLYPH_HEIGHT, GLYPH_ADVANCE)).toEqual([]);
  });

});

describe('buildShipSegments', () => {
  it('produces no segments for zero or negative counts', () => {
    expect(buildShipSegments(0, GLYPH_HEIGHT, 0.5)).toEqual([]);
    expect(buildShipSegments(-1, GLYPH_HEIGHT, 0.5)).toEqual([]);
  });

  it('keeps all coordinates finite and within the icon bounds', () => {
    const segments = buildShipSegments(3, GLYPH_HEIGHT, 0.5);
    expect(segments.length % 4).toBe(0);
    expect(segments.length).toBeGreaterThan(0);
    for (let i = 0; i < segments.length; i += 2) {
      expect(Number.isFinite(segments[i])).toBe(true);
      expect(Number.isFinite(segments[i + 1])).toBe(true);
      expect(Math.abs(segments[i + 1] ?? 0)).toBeLessThanOrEqual(GLYPH_HEIGHT / 2 + 1e-9);
    }
  });

  it('centers a single icon on the origin', () => {
    const segments = buildShipSegments(1, GLYPH_HEIGHT, 0.5);
    const xs = segments.filter((_, i) => i % 4 === 0 || i % 4 === 2);
    const ys = segments.filter((_, i) => i % 4 === 1 || i % 4 === 3);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs));
    expect(Math.min(...ys)).toBeCloseTo(-Math.max(...ys));
  });

  it('scales segment count linearly with the number of icons', () => {
    const one = buildShipSegments(1, GLYPH_HEIGHT, 0.5);
    expect(buildShipSegments(2, GLYPH_HEIGHT, 0.5).length).toBe(2 * one.length);
    expect(buildShipSegments(3, GLYPH_HEIGHT, 0.5).length).toBe(3 * one.length);
  });

  it('spreads multiple icons apart', () => {
    const one = buildShipSegments(1, GLYPH_HEIGHT, 0.5);
    const three = buildShipSegments(3, GLYPH_HEIGHT, 0.5);
    const maxX = (s: number[]) => Math.max(...s.filter((_, i) => i % 4 === 0 || i % 4 === 2));
    expect(maxX(three)).toBeGreaterThan(maxX(one));
  });
});

describe('buildTextSegments (unknown advance)', () => {
  it('renders unknown characters as a blank advance', () => {
    // '?' between two known glyphs shifts the second glyph by one advance.
    const withUnknown = buildTextSegments('O?O', GLYPH_HEIGHT, GLYPH_ADVANCE);
    const plain = buildTextSegments('OO', GLYPH_HEIGHT, GLYPH_ADVANCE);
    expect(withUnknown.length).toBe(plain.length);
    // The second O in 'O?O' sits half an advance further right than in
    // 'OO' (the extra blank advance also recenters the whole string).
    const firstSegmentCount = buildTextSegments('O', GLYPH_HEIGHT, GLYPH_ADVANCE).length;
    expect(withUnknown[firstSegmentCount]).toBeCloseTo(plain[firstSegmentCount] + GLYPH_ADVANCE / 2);
  });
});
