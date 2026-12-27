import { describe, expect, it } from 'vitest';
import { RETICLE_MAX_FRACTION, reticleToNdc } from './hud';

describe('reticleToNdc', () => {
  const out = { x: 0, y: 0 };

  it('center cursor maps to NDC origin', () => {
    reticleToNdc(0, 0, 1920, 1080, out);
    expect(out).toEqual({ x: 0, y: 0 });
  });

  it('full deflection maps to 35% of the smaller dimension, not the screen edge', () => {
    reticleToNdc(1, 1, 1000, 1000, out);
    expect(out.x).toBeCloseTo(0.7);
    expect(out.y).toBeCloseTo(0.7);
    reticleToNdc(1, 1, 1920, 1080, out);
    expect(out.x).toBeCloseTo((0.35 * 1080) / 960);
    expect(out.y).toBeCloseTo(0.7);
  });

  it('round-trips: NDC pixel equals the HUD reticle pixel for any cursor', () => {
    // HUD: left = w/2 + aimX * maxOffset, top = h/2 - aimY * maxOffset.
    // NDC: pixel = ((ndc + 1) / 2) * dimension.
    for (const [w, h] of [[1920, 1080], [1000, 1000], [800, 600]] as const) {
      const maxOffset = Math.min(w, h) * RETICLE_MAX_FRACTION;
      for (const [aimX, aimY] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.6, -0.8], [-0.3, 0.4]] as const) {
        reticleToNdc(aimX, aimY, w, h, out);
        expect(((out.x + 1) / 2) * w).toBeCloseTo(w / 2 + aimX * maxOffset);
        // Pixel Y is measured from the top: (1 - ndc.y) / 2 * h.
        expect(((1 - out.y) / 2) * h).toBeCloseTo(h / 2 - aimY * maxOffset);
      }
    }
  });
});
