import { describe, expect, it } from 'vitest';
import { RETICLE_MAX_FRACTION, computeLogoPaused, computeLogoVisible, reticleToNdc } from './hud';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

const stateOf = (gameOver = false, dying = false) => ({ gameOver, dying }) as unknown as SimState;
const inputOf = (locked = false) => ({ locked }) as unknown as InputState;

describe('computeLogoVisible', () => {
  it('true pre-start unlocked not gameOver', () => {
    expect(computeLogoVisible(stateOf(false, false), inputOf(false), false)).toBe(true);
  });

  it('false pre-start locked', () => {
    expect(computeLogoVisible(stateOf(false, false), inputOf(true), false)).toBe(false);
  });

  it('false started unlocked not gameOver (pause, not animated)', () => {
    expect(computeLogoVisible(stateOf(false, false), inputOf(false), true)).toBe(false);
  });

  it('true on gameOver started, unlocked and locked', () => {
    expect(computeLogoVisible(stateOf(true, false), inputOf(false), true)).toBe(true);
    expect(computeLogoVisible(stateOf(true, false), inputOf(true), true)).toBe(true);
  });
});

describe('computeLogoPaused', () => {
  it('true only for started + unlocked + !gameOver + !dying', () => {
    expect(computeLogoPaused(stateOf(false, false), inputOf(false), true)).toBe(true);
  });

  it('false when not started', () => {
    expect(computeLogoPaused(stateOf(false, false), inputOf(false), false)).toBe(false);
  });

  it('false when locked', () => {
    expect(computeLogoPaused(stateOf(false, false), inputOf(true), true)).toBe(false);
  });

  it('false on gameOver', () => {
    expect(computeLogoPaused(stateOf(true, false), inputOf(false), true)).toBe(false);
  });

  it('false when dying', () => {
    expect(computeLogoPaused(stateOf(false, true), inputOf(false), true)).toBe(false);
  });
});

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
