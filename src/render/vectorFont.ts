// Hand-authored stroke glyphs for the 3D core-wall HUD. Deliberately
// Three.js-free (plain arrays only) so buildTextSegments is unit-testable.
// Each glyph is an array of strokes; each stroke is a polyline of [x, y]
// points in a unit cell (x: 0-1 left to right, y: 0-1 bottom to top).

export const GLYPH_HEIGHT = 2.2;
export const GLYPH_ADVANCE = 1.7;
export const LINE_SPACING = 3.4;

// HUD label titles (SCORE / WAVE) at 60% of the full glyph size, so a
// 6-digit value fits cleanly on a 20-wide core face: `SCORE 999999`
// spans 16.84 units (half-width 8.42, leaving 1.58 u of margin per
// side) versus 20.24 units when the title is full size. Values keep
// the full GLYPH_HEIGHT / GLYPH_ADVANCE.
export const TITLE_GLYPH_HEIGHT = GLYPH_HEIGHT * 0.6;
export const TITLE_GLYPH_ADVANCE = GLYPH_ADVANCE * 0.6;

// Glyphs are narrower than they are tall so the advance leaves a gap.
export const GLYPH_WIDTH_FACTOR = 0.7;

export type GlyphPoint = [number, number];
export type GlyphStroke = GlyphPoint[];
export type Glyph = GlyphStroke[];

const GLYPHS: Record<string, Glyph> = {
  S: [
    [
      [1, 0.85],
      [0.6, 1],
      [0.2, 1],
      [0, 0.75],
      [0, 0.55],
      [0.5, 0.45],
      [1, 0.35],
      [1, 0.15],
      [0.6, 0],
      [0.2, 0],
      [0, 0.15],
    ],
  ],
  C: [
    [
      [0.9, 0.85],
      [0.6, 1],
      [0.25, 1],
      [0, 0.75],
      [0, 0.5],
      [0, 0.25],
      [0.25, 0],
      [0.6, 0],
      [0.9, 0.15],
    ],
  ],
  O: [
    [
      [0.5, 1],
      [0.85, 0.9],
      [1, 0.6],
      [1, 0.4],
      [0.85, 0.1],
      [0.5, 0],
      [0.15, 0.1],
      [0, 0.4],
      [0, 0.6],
      [0.15, 0.9],
      [0.5, 1],
    ],
  ],
  R: [
    [[0, 0], [0, 1]],
    [
      [0, 1],
      [0.6, 1],
      [0.9, 0.8],
      [0.9, 0.55],
      [0.6, 0.4],
      [0, 0.4],
    ],
    [[0.45, 0.4], [1, 0]],
  ],
  E: [
    [
      [1, 1],
      [0, 1],
      [0, 0],
      [1, 0],
    ],
    [[0, 0.5], [0.7, 0.5]],
  ],
  W: [[[0, 1], [0.25, 0], [0.5, 0.7], [0.75, 0], [1, 1]]],
  A: [
    [
      [0, 0],
      [0.5, 1],
      [1, 0],
    ],
    [[0.25, 0.4], [0.75, 0.4]],
  ],
  V: [[[0, 1], [0.5, 0], [1, 1]]],
  H: [
    [[0, 0], [0, 1]],
    [[1, 0], [1, 1]],
    [[0, 0.5], [1, 0.5]],
  ],
  U: [
    [
      [0, 1],
      [0, 0.25],
      [0.25, 0],
      [0.5, 0],
      [0.75, 0],
      [1, 0.25],
      [1, 1],
    ],
  ],
  L: [[[0, 1], [0, 0], [1, 0]]],
  T: [
    [[0, 1], [1, 1]],
    [[0.5, 1], [0.5, 0]],
  ],
  M: [[[0, 0], [0, 1], [0.5, 0.35], [1, 1], [1, 0]]],
  N: [[[0, 0], [0, 1], [1, 0], [1, 1]]],
  I: [
    [[0.5, 0], [0.5, 1]],
    [[0.25, 1], [0.75, 1]],
    [[0.25, 0], [0.75, 0]],
  ],
  D: [
    [[0, 0], [0, 1]],
    [
      [0, 1],
      [0.55, 1],
      [0.85, 0.85],
      [1, 0.6],
      [1, 0.4],
      [0.85, 0.15],
      [0.55, 0],
      [0, 0],
    ],
  ],
  '0': [
    [
      [0.5, 1],
      [0.85, 0.9],
      [1, 0.6],
      [1, 0.4],
      [0.85, 0.1],
      [0.5, 0],
      [0.15, 0.1],
      [0, 0.4],
      [0, 0.6],
      [0.15, 0.9],
      [0.5, 1],
    ],
  ],
  '1': [
    [
      [0.3, 1],
      [0.5, 0.85],
      [0.5, 0],
    ],
    [[0.25, 0], [0.75, 0]],
  ],
  '2': [
    [
      [0, 1],
      [0.6, 1],
      [0.9, 0.8],
      [0.9, 0.55],
      [0.5, 0.45],
      [0, 0],
    ],
    [[0, 0], [1, 0]],
  ],
  '3': [
    [
      [0.1, 1],
      [0.6, 1],
      [0.9, 0.8],
      [0.9, 0.55],
      [0.6, 0.45],
      [0.9, 0.35],
      [0.9, 0.15],
      [0.6, 0],
      [0.1, 0],
    ],
  ],
  '4': [
    [
      [0, 0.4],
      [0.7, 1],
      [0.7, 0],
    ],
    [[0, 0.4], [1, 0.4]],
  ],
  '5': [
    [
      [1, 1],
      [0, 1],
      [0, 0.55],
      [0.5, 0.45],
      [0.9, 0.35],
      [0.9, 0.15],
      [0.6, 0],
      [0, 0],
    ],
  ],
  '6': [
    // Single stroke: stem tip at top right, down the left side, around
    // the bottom loop (same octagon as '8'), then back across the loop
    // top to the left side so the loop is closed.
    [
      [0.9, 0.9],
      [0.5, 1],
      [0.15, 0.85],
      [0, 0.5],
      [0.15, 0.1],
      [0.5, 0],
      [0.85, 0.1],
      [1, 0.25],
      [0.85, 0.45],
      [0.5, 0.5],
      [0.15, 0.45],
      [0, 0.5],
    ],
  ],
  '7': [[[0, 1], [1, 1], [0.5, 0]]],
  '8': [
    [
      [0.5, 1],
      [0.85, 0.9],
      [1, 0.7],
      [0.85, 0.55],
      [0.5, 0.5],
      [0.15, 0.55],
      [0, 0.7],
      [0.15, 0.9],
      [0.5, 1],
    ],
    [
      [0.5, 0.5],
      [0.85, 0.45],
      [1, 0.25],
      [0.85, 0.1],
      [0.5, 0],
      [0.15, 0.1],
      [0, 0.25],
      [0.15, 0.45],
      [0.5, 0.5],
    ],
  ],
  '9': [
    // Single stroke: one descending leg on the right only, up around
    // the top loop (same octagon as '8'), then back across the loop
    // bottom to the stem. The previous version also ran the loop's
    // left side down to y=0.1, giving '9' a second leg and making it
    // read as A/8/H.
    [
      [0.85, 0],
      [0.85, 0.55],
      [1, 0.7],
      [0.85, 0.9],
      [0.5, 1],
      [0.15, 0.9],
      [0, 0.7],
      [0.15, 0.55],
      [0.5, 0.5],
      [0.85, 0.55],
    ],
  ],
  '/': [[[0.85, 1], [0.15, 0]]],
  ' ': [],
};

export function glyphStrokes(ch: string): Glyph | undefined {
  return ch === ' ' ? undefined : GLYPHS[ch];
}

/** One run of text drawn at a single glyph size. */
export interface TextRun {
  text: string;
  glyphHeight: number;
  advance: number;
}

/**
 * Flatten runs of text (each at its own glyph size) into segment
 * endpoint pairs (x, y, x, y, ...) in plane-local coordinates,
 * centered horizontally on x=0. All runs share one baseline: the
 * bottom of the tallest run sits at `-tallestHeight / 2`, so a
 * smaller label sits on the same baseline as a full-size value
 * instead of floating centered against it. Unknown characters
 * render as a blank advance at their run's advance.
 */
export function buildTextRunsSegments(runs: readonly TextRun[]): number[] {
  const chars: { ch: string; glyphHeight: number; advance: number }[] = [];
  let tallestHeight = 0;
  for (const run of runs) {
    tallestHeight = Math.max(tallestHeight, run.glyphHeight);
    for (const ch of run.text) chars.push({ ch, glyphHeight: run.glyphHeight, advance: run.advance });
  }
  if (chars.length === 0) return [];
  const last = chars[chars.length - 1]!;
  const totalWidth =
    chars.slice(0, -1).reduce((sum, c) => sum + c.advance, 0) + last.glyphHeight * GLYPH_WIDTH_FACTOR;
  const baselineY = -tallestHeight / 2;
  const segments: number[] = [];
  let originX = -totalWidth / 2;
  for (const { ch, glyphHeight, advance } of chars) {
    const glyph = GLYPHS[ch];
    if (glyph) {
      const glyphWidth = glyphHeight * GLYPH_WIDTH_FACTOR;
      for (const stroke of glyph) {
        for (let p = 0; p + 1 < stroke.length; p++) {
          const a = stroke[p];
          const b = stroke[p + 1];
          if (!a || !b) continue;
          segments.push(
            originX + a[0] * glyphWidth,
            baselineY + a[1] * glyphHeight,
            originX + b[0] * glyphWidth,
            baselineY + b[1] * glyphHeight,
          );
        }
      }
    }
    originX += advance;
  }
  return segments;
}

/**
 * Flatten `text` into segment endpoint pairs (x, y, x, y, ...) in
 * plane-local coordinates, centered horizontally on x=0 and vertically
 * on y=0. Unknown characters render as a blank advance.
 */
export function buildTextSegments(text: string, glyphHeight: number, advance: number): number[] {
  return buildTextRunsSegments([{ text, glyphHeight, advance }]);
}

/**
 * Flatten a smaller label followed by a full-size numeric value
 * (`SCORE 999999`), separated by one full-size advance of blank
 * space. The label uses the title size, the value the full size,
 * and both share the value's baseline.
 */
export function buildLabelValueSegments(
  label: string,
  value: string,
  labelHeight: number,
  labelAdvance: number,
  valueHeight: number,
  valueAdvance: number,
): number[] {
  return buildTextRunsSegments([
    { text: label, glyphHeight: labelHeight, advance: labelAdvance },
    { text: ' ', glyphHeight: valueHeight, advance: valueAdvance },
    { text: value, glyphHeight: valueHeight, advance: valueAdvance },
  ]);
}

// Top-down miniature of the player ship (src/render/ship.ts): pointed nose
// at the top (y=1), swept wing tips at the sides, flat tail at the bottom.
// Same unit-cell convention as glyphs (x: 0-1 left to right, y: 0-1 bottom
// to top). The outline merges fuselage and wings; the spine and wing-root
// diagonals keep it readable at HUD size.
const SHIP_STROKES: Glyph = [
  [
    [0.5, 1],
    [0.72, 0.62],
    [1, 0.32],
    [0.78, 0],
    [0.22, 0],
    [0, 0.32],
    [0.28, 0.62],
    [0.5, 1],
  ],
  [[0.5, 1], [0.5, 0]],
  [[0.5, 0.68], [1, 0.32]],
  [[0.5, 0.68], [0, 0.32]],
];

// Ship icons are slightly narrower than they are tall, matching the real
// ship's wingspan (2.4) to length (2.9) ratio.
const SHIP_WIDTH_FACTOR = 0.85;

/**
 * Flatten `count` miniature ship icons into segment endpoint pairs
 * (x, y, x, y, ...), centered horizontally on x=0 and vertically on y=0.
 * One icon per hull point, so icons disappear one by one as hull drops.
 */
export function buildShipSegments(count: number, iconHeight: number, spacing: number): number[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];
  const iconWidth = iconHeight * SHIP_WIDTH_FACTOR;
  const totalWidth = n * iconWidth + (n - 1) * spacing;
  const segments: number[] = [];
  for (let i = 0; i < n; i++) {
    const originX = -totalWidth / 2 + i * (iconWidth + spacing);
    for (const stroke of SHIP_STROKES) {
      for (let p = 0; p + 1 < stroke.length; p++) {
        const a = stroke[p];
        const b = stroke[p + 1];
        if (!a || !b) continue;
        segments.push(
          originX + a[0] * iconWidth,
          (a[1] - 0.5) * iconHeight,
          originX + b[0] * iconWidth,
          (b[1] - 0.5) * iconHeight,
        );
      }
    }
  }
  return segments;
}
