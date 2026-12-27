import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
import { createSimState } from './game';
import { createInputState } from './input';
import { updateLasers } from './lasers';

const dt = DEFAULT_CONFIG.dt;

describe('updateLasers', () => {
  it('fire spawns at nose with forward velocity', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    const laser = state.lasers[0];
    expect(laser?.active).toBe(true);
    expect(laser?.position).toEqual({ x: 0, y: 0, z: 26 }); // spawn z=28, nose -2
    expect(laser?.velocity).toEqual({ x: 0, y: 0, z: -90 });
    expect(laser?.life).toBeCloseTo(DEFAULT_CONFIG.laserLife);
    expect(state.ship.fireCooldown).toBeCloseTo(DEFAULT_CONFIG.fireInterval);
  });

  it('fires along input.aimDir, not ship forward, from the nose', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.aimDir = { x: 1, y: 0, z: 0 };
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    const laser = state.lasers[0];
    expect(laser?.active).toBe(true);
    expect(laser?.position).toEqual({ x: 0, y: 0, z: 26 }); // nose, as before
    expect(laser?.velocity).toEqual({ x: 90, y: 0, z: 0 });
  });

  it('aimDir is normalized before scaling by laserSpeed', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.aimDir = { x: 0.6, y: 0.8, z: 0 };
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers[0]?.velocity).toEqual({ x: 54, y: 72, z: 0 });

    const state2 = createSimState(DEFAULT_CONFIG);
    const input2 = createInputState();
    input2.aimDir = { x: 0, y: 2, z: 0 }; // non-unit
    input2.firing = true;
    updateLasers(state2, input2, dt, DEFAULT_CONFIG);
    expect(state2.lasers[0]?.velocity).toEqual({ x: 0, y: 90, z: 0 });
  });

  it('degenerate aimDir falls back to ship forward', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.aimDir = { x: 0, y: 0, z: 0 };
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers[0]?.velocity).toEqual({ x: 0, y: 0, z: -90 });
  });

  it('aimDir wins over a rotated ship forward; nose follows orientation', () => {
    const state = createSimState(DEFAULT_CONFIG);
    // +90° yaw about Y: ship forward becomes -X, nose is at (-2, 0, 28).
    state.ship.orientation = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    const input = createInputState();
    input.aimDir = { x: 0, y: 0, z: -1 };
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers[0]?.position.x).toBeCloseTo(-2);
    expect(state.lasers[0]?.position.y).toBeCloseTo(0);
    expect(state.lasers[0]?.position.z).toBeCloseTo(28);
    expect(state.lasers[0]?.velocity).toEqual({ x: 0, y: 0, z: -90 });
  });

  it('cooldown blocks second shot, then allows after interval', () => {
    const state = createSimState(DEFAULT_CONFIG);
    // Fire along x=20 so lasers stay in the corridor (no core despawn).
    state.ship.position = { x: 20, y: 0, z: 28 };
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active).length).toBe(1);
    for (let i = 0; i < 10; i++) updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active).length).toBe(2);
  });

  it('no fire when not firing', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.every((l) => !l.active)).toBe(true);
  });

  it('expiry after laserLife', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    input.firing = false;
    // Move laser into corridor centre so wall despawn does not trigger first:
    // it travels -Z from 26; core at z<=10 would despawn it. Place it at x=20
    // (outside core x range) by teleporting for the expiry test.
    const laser = state.lasers[0];
    if (laser) {
      laser.position = { x: 20, y: 0, z: 20 };
      laser.velocity = { x: 0, y: 0, z: 0 };
      laser.life = 0.01;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(laser?.active).toBe(false);
  });

  it('wall and core despawn', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 39.9, y: 0, z: 0 };
      laser.velocity = { x: 90, y: 0, z: 0 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(laser?.active).toBe(false);

    const state2 = createSimState(DEFAULT_CONFIG);
    const laser2 = state2.lasers[0];
    if (laser2) {
      laser2.active = true;
      laser2.position = { x: 0, y: 0, z: 11 };
      laser2.velocity = { x: 0, y: 0, z: -90 };
      laser2.life = 1;
    }
    updateLasers(state2, input, dt, DEFAULT_CONFIG);
    expect(laser2?.active).toBe(false);
  });

  it('pool reuse: first inactive slot', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    // Deactivate slot 0 manually, fire again after cooldown expires.
    const first = state.lasers[0];
    if (first) first.active = false;
    state.ship.fireCooldown = 0;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers[0]?.active).toBe(true);
    expect(state.lasers[1]?.active).toBe(false);
  });
});
