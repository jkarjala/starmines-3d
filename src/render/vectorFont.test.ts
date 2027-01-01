import { describe, expect, it } from 'vitest';
import {
  GLYPH_ADVANCE,
  GLYPH_HEIGHT,
  GLYPH_WIDTH_FACTOR,
  TITLE_GLYPH_ADVANCE,
  TITLE_GLYPH_HEIGHT,
  buildLabelValueSegments,
  buildShipSegments,
  buildTextSegments,
  glyphStrokes,
} from './vectorFont';

const CHARSET = 'SCOREWAVHULTMIND0123456789/';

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

describe('STARMINES 3D logo glyphs', () => {
  it('produces segments for every non-space character in STARMINES 3D', () => {
    for (const ch of 'STARMINES 3D') {
      if (ch === ' ') continue;
      expect(buildTextSegments(ch, GLYPH_HEIGHT, GLYPH_ADVANCE).length, `char ${ch}`).toBeGreaterThanOrEqual(4);
    }
  });

  it('produces non-empty finite segments for STARMINES 3D', () => {
    const segments = buildTextSegments('STARMINES 3D', GLYPH_HEIGHT, GLYPH_ADVANCE);
    expect(segments.length).toBeGreaterThan(0);
    expect(segments.length % 4).toBe(0);
    for (const value of segments) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('exposes glyphStrokes for the new glyphs and undefined for space and unknown characters', () => {
    for (const ch of 'TMNID') {
      expect(glyphStrokes(ch), `glyph ${ch}`).toBeDefined();
    }
    expect(glyphStrokes('T')).toBeDefined();
    expect(glyphStrokes(' ')).toBeUndefined();
    expect(glyphStrokes('?')).toBeUndefined();
  });

  it('keeps the five new glyphs distinct from each other and from existing glyphs', () => {
    // Only new glyphs are checked against each other / existing glyphs:
    // 'O' and '0' already share identical strokes in the pre-existing font.
    const existing = 'SCOREWAVHUL0123456789/';
    const newGlyphs = 'TMNID';
    const seen = new Map<string, string>();
    for (const ch of newGlyphs) {
      const strokes = glyphStrokes(ch);
      expect(strokes, `glyph ${ch}`).toBeDefined();
      const key = JSON.stringify(strokes);
      expect(seen.has(key), `glyph ${ch} duplicates ${seen.get(key)}`).toBe(false);
      seen.set(key, ch);
      for (const other of existing) {
        expect(key, `glyph ${ch} duplicates existing glyph ${other}`).not.toBe(JSON.stringify(glyphStrokes(other)));
      }
    }
  });
});

// Decode a single glyph's segments back to unit-cell coordinates
// (x: 0-1 left to right, y: 0-1 bottom to top), as authored in GLYPHS.
function decodeGlyph(ch: string): { x: number; y: number }[][] {
  const glyphWidth = GLYPH_HEIGHT * GLYPH_WIDTH_FACTOR;
  const originX = -glyphWidth / 2;
  const segments = buildTextSegments(ch, GLYPH_HEIGHT, GLYPH_ADVANCE);
  const pairs: { x: number; y: number }[][] = [];
  for (let i = 0; i + 3 < segments.length; i += 4) {
    pairs.push([
      { x: ((segments[i] ?? 0) - originX) / glyphWidth, y: (segments[i + 1] ?? 0) / GLYPH_HEIGHT + 0.5 },
      { x: ((segments[i + 2] ?? 0) - originX) / glyphWidth, y: (segments[i + 3] ?? 0) / GLYPH_HEIGHT + 0.5 },
    ]);
  }
  return pairs;
}

describe('digit glyph readability', () => {
  it('gives 9 a single descending leg on the right', () => {
    // Regression: 9 used to run the loop's left side down to y=0.1 as
    // well as the right stem, so it read as A/8/H. Below the loop
    // (y < 0.4) every endpoint must stay on the right half.
    for (const pair of decodeGlyph('9')) {
      for (const p of pair) {
        if (p.y < 0.4) expect(p.x, `9 endpoint ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(0.6);
      }
    }
  });

  it('closes the 6 loop across its full width', () => {
    // The loop-top edge must span from the left edge to the middle,
    // not stop short at x=0.3 leaving the loop open.
    const spans = decodeGlyph('6').some(
      ([a, b]) =>
        a &&
        b &&
        a.y >= 0.4 &&
        a.y <= 0.6 &&
        b.y >= 0.4 &&
        b.y <= 0.6 &&
        Math.min(a.x, b.x) <= 0.15 &&
        Math.max(a.x, b.x) >= 0.5,
    );
    expect(spans).toBe(true);
  });

  it('keeps every digit distinct from the others', () => {
    const seen = new Map<string, string>();
    for (const ch of '0123456789') {
      const key = JSON.stringify(buildTextSegments(ch, GLYPH_HEIGHT, GLYPH_ADVANCE));
      expect(seen.has(key), `digit ${ch} duplicates ${seen.get(key)}`).toBe(false);
      seen.set(key, ch);
    }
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

describe('buildLabelValueSegments', () => {
  const labelValue = (label: string, value: string) =>
    buildLabelValueSegments(label, value, TITLE_GLYPH_HEIGHT, TITLE_GLYPH_ADVANCE, GLYPH_HEIGHT, GLYPH_ADVANCE);

  it('keeps the title smaller than the full-size value', () => {
    expect(TITLE_GLYPH_HEIGHT).toBeLessThan(GLYPH_HEIGHT);
    expect(TITLE_GLYPH_ADVANCE).toBeLessThan(GLYPH_ADVANCE);
    expect(TITLE_GLYPH_HEIGHT).toBeCloseTo(GLYPH_HEIGHT * 0.6);
    expect(TITLE_GLYPH_ADVANCE).toBeCloseTo(GLYPH_ADVANCE * 0.6);
  });

  it('fits a 6-digit score cleanly on a 20-wide core face', () => {
    const segments = labelValue('SCORE', '123456');
    expect(segments.length % 4).toBe(0);
    const xs = segments.filter((_, i) => i % 4 === 0 || i % 4 === 2);
    // Full-size titles span 20.24 units and overflow the face; the
    // smaller title spans 16.84, leaving >1 u of margin per side.
    expect(Math.max(...xs)).toBeLessThanOrEqual(9);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-9);
    expect(Math.max(...xs)).toBeCloseTo(8.42);
  });

  it('keeps the value at full glyph height on a shared baseline', () => {
    const segments = labelValue('SCORE', '123456');
    const ys = segments.filter((_, i) => i % 4 === 1 || i % 4 === 3);
    expect(Math.max(...ys)).toBeCloseTo(GLYPH_HEIGHT / 2);
    expect(Math.min(...ys)).toBeCloseTo(-GLYPH_HEIGHT / 2);
  });

  it('draws the title at title height, baseline-aligned with the value', () => {
    const segments = labelValue('SCORE', '1');
    // The first glyph's segments lead the array, in the same order
    // and count as a standalone 'S'.
    const firstGlyphCount = buildTextSegments('S', GLYPH_HEIGHT, GLYPH_ADVANCE).length;
    const titleYs = segments.slice(0, firstGlyphCount).filter((_, i) => i % 4 === 1 || i % 4 === 3);
    expect(Math.max(...titleYs) - Math.min(...titleYs)).toBeCloseTo(TITLE_GLYPH_HEIGHT);
    // Bottom-aligned with the full-size digits, not vertically centered.
    expect(Math.min(...titleYs)).toBeCloseTo(-GLYPH_HEIGHT / 2);
    expect(Math.max(...titleYs)).toBeCloseTo(-GLYPH_HEIGHT / 2 + TITLE_GLYPH_HEIGHT);
  });

  it('produces segments for WAVE at title size', () => {
    expect(labelValue('WAVE', '12').length).toBeGreaterThan(0);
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
