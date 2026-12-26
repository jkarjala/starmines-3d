import { describe, expect, it } from 'vitest';
import { WallFaceId } from './arena';
import { DEFAULT_CONFIG } from './config';
import { createSimState, resetSim, stepSim } from './game';
import { createInputState } from './input';

const dt = DEFAULT_CONFIG.dt;

describe('createSimState', () => {
  it('spawn state', () => {
    const state = createSimState(DEFAULT_CONFIG);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(state.ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(state.ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(state.lasers.length).toBe(32);
    expect(state.lasers.every((l) => !l.active)).toBe(true);
    expect(state.mines).toEqual([]);
    expect(state.wave).toBe(0);
    expect(state.hull).toBe(3);
    expect(state.score).toBe(0);
    expect(state.gameOver).toBe(false);
    expect(state.time).toBe(0);
    expect(state.faces.length).toBe(12);
  });
});

describe('stepSim', () => {
  it('integrates ship, bounces, flashes and proximity in one step', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.ship.position = { x: 39.0, y: 0, z: 0 };
    state.ship.velocity = { x: 20, y: 0, z: 0 };
    const input = createInputState();
    input.locked = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    // Position after integration: 39 + 20/60 = 39.333, clamped to 38.8
    expect(state.ship.position.x).toBeCloseTo(38.8);
    expect(state.ship.velocity.x).toBeCloseTo(-20);
    // Decay runs after collision in stepSim order.
    expect(state.faces[WallFaceId.OuterPosX]?.flash).toBeCloseTo(Math.exp(-6 * dt));
    expect(state.faces[WallFaceId.OuterPosX]?.proximity).toBe(1);
    expect(state.time).toBeCloseTo(dt);
  });

  it('mouse deltas zeroed after step', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.mouseDX = 50;
    input.mouseDY = -20;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(input.mouseDX).toBe(0);
    expect(input.mouseDY).toBe(0);
  });

  it('flash decays exp(-6dt) on a step without a bounce', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.faces[WallFaceId.OuterPosX]!.flash = 1;
    const input = createInputState();
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.flash).toBeCloseTo(Math.exp(-6 * dt));
  });

  it('laser fired from post-rotation orientation', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.mouseDX = 100; // yaw right
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    const laser = state.lasers[0];
    expect(laser?.active).toBe(true);
    expect(laser?.velocity.x).toBeGreaterThan(0);
    expect(laser?.velocity.z).toBeLessThan(0);
  });

  it('resetSim restores spawn and clears lasers/score', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    state.score = 999;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(state.lasers.every((l) => !l.active)).toBe(true);
    expect(state.score).toBe(0);
    expect(state.time).toBe(0);
  });
});
