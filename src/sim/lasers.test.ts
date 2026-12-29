import { describe, expect, it } from 'vitest';
import { WallFaceId } from './arena';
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
    for (let i = 0; i < 15; i++) updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active).length).toBe(2);
  });

  it('overcharge fires twin bolts converging on the aim point at half interval', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    const input = createInputState();
    input.firing = true;
    input.aimTargetPoint = { x: 0, y: 0, z: -10 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    const active = state.lasers.filter((l) => l.active);
    expect(active).toHaveLength(2);
    expect(state.ship.fireCooldown).toBeCloseTo(DEFAULT_CONFIG.fireInterval / 2);
    // Bolts offset along ship-right (+X at identity orientation).
    const xs = active.map((l) => l.position.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(-DEFAULT_CONFIG.overchargeBoltOffset);
    expect(xs[1]).toBeCloseTo(DEFAULT_CONFIG.overchargeBoltOffset);
    // Converging: each bolt's velocity points from its own spawn
    // position at the aim point, so the left bolt veers right and the
    // right bolt veers left; both travel -Z.
    expect(active[0]?.velocity.z).toBeLessThan(0);
    expect(active[1]?.velocity.z).toBeLessThan(0);
    expect(active[0]?.velocity.x).toBeGreaterThan(0);
    expect(active[1]?.velocity.x).toBeLessThan(0);
    for (const bolt of active) {
      const dx = input.aimTargetPoint.x - bolt.position.x;
      const dy = input.aimTargetPoint.y - bolt.position.y;
      const dz = input.aimTargetPoint.z - bolt.position.z;
      // (target - position) x velocity == 0 when aimed at the target.
      expect(dy * bolt.velocity.z - dz * bolt.velocity.y).toBeCloseTo(0, 6);
      expect(dz * bolt.velocity.x - dx * bolt.velocity.z).toBeCloseTo(0, 6);
      expect(dx * bolt.velocity.y - dy * bolt.velocity.x).toBeCloseTo(0, 6);
    }
  });

  it('overcharge bolt falls back to aimDir when the aim point is its spawn', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    const input = createInputState();
    input.firing = true;
    input.aimDir = { x: 0, y: 0, z: -1 };
    // Ship at origin: nose is (0, 0, -2), left bolt spawns at
    // (-0.9, 0, -2) — put the aim point exactly there.
    state.ship.position = { x: 0, y: 0, z: 0 };
    input.aimTargetPoint = { x: -DEFAULT_CONFIG.overchargeBoltOffset, y: 0, z: -2 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    const active = state.lasers.filter((l) => l.active);
    expect(active).toHaveLength(2);
    expect(active[0]?.velocity).toEqual({ x: 0, y: 0, z: -DEFAULT_CONFIG.laserSpeed });
    // The right bolt still aims at the point, straight across.
    expect(active[1]?.velocity).toEqual({ x: -DEFAULT_CONFIG.laserSpeed, y: 0, z: 0 });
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

  it('outer wall hit records laserFlash at the exact plane', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 39.9, y: 3, z: -2 };
      laser.velocity = { x: 90, y: 0, z: 0 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(laser?.active).toBe(false);
    const face = state.faces[WallFaceId.OuterPosX];
    expect(face?.laserFlash).toBe(1);
    expect(face?.laserFlashPoint).toEqual({ x: 40, y: 3, z: -2 });
    expect(face?.flash).toBe(0);
  });

  it('diagonal wall hit records exact tangential coordinates', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 39.9, y: 0, z: 0 };
      laser.velocity = { x: 90, y: 30, z: -15 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    const point = state.faces[WallFaceId.OuterPosX]?.laserFlashPoint;
    expect(point?.x).toBeCloseTo(40);
    expect(point?.y).toBeCloseTo(0.5 * (0.1 / 1.5));
    expect(point?.z).toBeCloseTo(-0.25 * (0.1 / 1.5));
  });

  it('corner wall hit sets both faces', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 39.9, y: 39.9, z: 0 };
      laser.velocity = { x: 90, y: 90, z: 0 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.laserFlash).toBe(1);
    expect(state.faces[WallFaceId.OuterPosY]?.laserFlash).toBe(1);
    expect(state.faces[WallFaceId.OuterPosX]?.laserFlashPoint).toEqual({ x: 40, y: 40, z: 0 });
  });

  it('core hit and life expiry record no laserFlash', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 0, y: 0, z: 11 };
      laser.velocity = { x: 0, y: 0, z: -90 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(laser?.active).toBe(false);
    expect(state.faces.every((f) => f.laserFlash === 0)).toBe(true);

    const state2 = createSimState(DEFAULT_CONFIG);
    const laser2 = state2.lasers[0];
    if (laser2) {
      laser2.active = true;
      laser2.position = { x: 20, y: 0, z: 20 };
      laser2.velocity = { x: 0, y: 0, z: 0 };
      laser2.life = 0.01;
    }
    updateLasers(state2, input, dt, DEFAULT_CONFIG);
    expect(laser2?.active).toBe(false);
    expect(state2.faces.every((f) => f.laserFlash === 0)).toBe(true);
  });

  it('laser hit does not disturb a bounce flash on the same face', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    const face = state.faces[WallFaceId.OuterPosX];
    if (face) {
      face.flash = 0.5;
      face.flashPoint = { x: 1, y: 2, z: 3 };
    }
    const laser = state.lasers[0];
    if (laser) {
      laser.active = true;
      laser.position = { x: 39.9, y: 0, z: 0 };
      laser.velocity = { x: 90, y: 0, z: 0 };
      laser.life = 1;
    }
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(face?.flash).toBe(0.5);
    expect(face?.flashPoint).toEqual({ x: 1, y: 2, z: 3 });
    expect(face?.laserFlash).toBe(1);
  });

  // Pre-activate `count` pool slots as stationary shots in the corridor
  // (x=20 is outside the core, velocity 0 so the movement pass keeps them).
  function activateLasers(state: ReturnType<typeof createSimState>, count: number): void {
    for (let i = 0; i < count; i++) {
      const laser = state.lasers[i];
      if (!laser) return;
      laser.active = true;
      laser.position = { x: 20, y: 0, z: 20 };
      laser.velocity = { x: 0, y: 0, z: 0 };
      laser.life = 1;
    }
  }

  it('normal mode blocks firing at maxLasersInFlight without consuming cooldown', () => {
    const state = createSimState(DEFAULT_CONFIG);
    activateLasers(state, DEFAULT_CONFIG.maxLasersInFlight);
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxLasersInFlight);
    expect(state.ship.fireCooldown).toBe(0);
    expect(state.flags.laserFired).toBe(false);
    // Firing resumes as soon as a slot frees.
    const first = state.lasers[0];
    if (first) first.active = false;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxLasersInFlight);
    expect(state.ship.fireCooldown).toBeCloseTo(DEFAULT_CONFIG.fireInterval);
  });

  it('normal mode fires when one below the cap', () => {
    const state = createSimState(DEFAULT_CONFIG);
    activateLasers(state, DEFAULT_CONFIG.maxLasersInFlight - 1);
    const input = createInputState();
    input.firing = true;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxLasersInFlight);
  });

  it('overcharge blocks firing at maxOverchargeLasersInFlight', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    activateLasers(state, DEFAULT_CONFIG.maxOverchargeLasersInFlight);
    const input = createInputState();
    input.firing = true;
    input.aimTargetPoint = { x: 0, y: 0, z: -10 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxOverchargeLasersInFlight);
    expect(state.ship.fireCooldown).toBe(0);
    expect(state.flags.laserFired).toBe(false);
  });

  it('overcharge twin volley spawns only the bolts that fit under the cap', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    activateLasers(state, DEFAULT_CONFIG.maxOverchargeLasersInFlight - 1);
    const input = createInputState();
    input.firing = true;
    input.aimTargetPoint = { x: 0, y: 0, z: -10 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxOverchargeLasersInFlight);
    expect(state.ship.fireCooldown).toBeCloseTo(DEFAULT_CONFIG.fireInterval / 2);
  });

  it('overcharge fires a twin volley when two below the cap', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    activateLasers(state, DEFAULT_CONFIG.maxOverchargeLasersInFlight - 2);
    const input = createInputState();
    input.firing = true;
    input.aimTargetPoint = { x: 0, y: 0, z: -10 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxOverchargeLasersInFlight);
  });

  it('cap follows overcharge state: 6 in flight blocks normal but not overcharge', () => {
    const state = createSimState(DEFAULT_CONFIG);
    activateLasers(state, DEFAULT_CONFIG.maxLasersInFlight + 1);
    const input = createInputState();
    input.firing = true;
    input.aimTargetPoint = { x: 0, y: 0, z: -10 };
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxLasersInFlight + 1);
    state.overchargeTimer = DEFAULT_CONFIG.overchargeDuration;
    updateLasers(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.filter((l) => l.active)).toHaveLength(DEFAULT_CONFIG.maxLasersInFlight + 3);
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
