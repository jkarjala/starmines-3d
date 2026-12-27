import { describe, expect, it } from 'vitest';
import { createVec3 } from '../sim/vec3';
import { laserRenderPosition } from './lasers';

describe('laserRenderPosition', () => {
  it('renders at the previous position at alpha 0 and the current at alpha 1', () => {
    const out = createVec3();
    laserRenderPosition({ x: 0, y: 0, z: 26 }, { x: 0, y: 0, z: 24.5 }, true, 0, out);
    expect(out).toEqual({ x: 0, y: 0, z: 26 });
    laserRenderPosition({ x: 0, y: 0, z: 26 }, { x: 0, y: 0, z: 24.5 }, true, 1, out);
    expect(out).toEqual({ x: 0, y: 0, z: 24.5 });
  });

  it('interpolates linearly between ticks (the 240 Hz sub-frames)', () => {
    const out = createVec3();
    // One tick of travel at laserSpeed 90 / dt 60 = 1.5 u.
    laserRenderPosition({ x: 0, y: 0, z: 26 }, { x: 0, y: 0, z: 24.5 }, true, 0.25, out);
    expect(out.z).toBeCloseTo(25.625);
    laserRenderPosition({ x: 0, y: 0, z: 26 }, { x: 0, y: 0, z: 24.5 }, true, 0.5, out);
    expect(out.z).toBeCloseTo(25.25);
    laserRenderPosition({ x: 0, y: 0, z: 26 }, { x: 0, y: 0, z: 24.5 }, true, 0.75, out);
    expect(out.z).toBeCloseTo(24.875);
  });

  it('renders a just-spawned laser at its current position regardless of alpha', () => {
    const out = createVec3();
    // Stale previous position from a dead pool slot must not be used.
    laserRenderPosition({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 26 }, false, 0.5, out);
    expect(out).toEqual({ x: 0, y: 0, z: 26 });
  });

  it('clamps alpha outside [0, 1]', () => {
    const out = createVec3();
    laserRenderPosition({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, true, -0.5, out);
    expect(out).toEqual({ x: 1, y: 2, z: 3 });
    laserRenderPosition({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, true, 1.5, out);
    expect(out).toEqual({ x: 4, y: 5, z: 6 });
  });
});
