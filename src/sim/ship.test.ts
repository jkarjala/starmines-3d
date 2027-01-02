import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
import { applyAimDelta, createInputState, rescaleAimAxis } from './input';
import { autoSteerShip, createShipScratch, integrateShip, respawnShip, shipForward, shipRight, shipUp } from './ship';
import type { ShipState } from './ship';
import { createVec3 } from './vec3';

const dt = DEFAULT_CONFIG.dt;

function makeShip(): ShipState {
  return {
    position: { x: 0, y: 0, z: 28 },
    velocity: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    fireCooldown: 0,
    alive: true,
    spawnShieldTimer: 0,
    spawnShieldPending: false,
    shieldFlashTimer: 0,
  };
}

function step(ship: ShipState, input: ReturnType<typeof createInputState>, steps = 1) {
  const scratch = createShipScratch();
  for (let i = 0; i < steps; i++) integrateShip(ship, input, dt, DEFAULT_CONFIG, scratch);
}

describe('ship thrust', () => {
  it('W accelerates along forward (-Z), S reverses', () => {
    const ship = makeShip();
    const input = createInputState();
    input.forward = true;
    step(ship, input, 1);
    expect(ship.velocity.z).toBeCloseTo(-30 * dt);
    expect(ship.velocity.x).toBeCloseTo(0);
    const ship2 = makeShip();
    const input2 = createInputState();
    input2.back = true;
    step(ship2, input2, 1);
    expect(ship2.velocity.z).toBeCloseTo(30 * dt);
  });

  it('A/D/R/F strafe along local axes', () => {
    type BoolKey = 'strafeRight' | 'strafeLeft' | 'up' | 'down';
    const cases: Array<[BoolKey, 'x' | 'y' | 'z', number]> = [
      ['strafeRight', 'x', 22 * dt],
      ['strafeLeft', 'x', -22 * dt],
      ['up', 'y', 22 * dt],
      ['down', 'y', -22 * dt],
    ];
    for (const [key, axis, expected] of cases) {
      const ship = makeShip();
      const input = createInputState();
      input[key] = true;
      step(ship, input, 1);
      expect(ship.velocity[axis]).toBeCloseTo(expected);
    }
  });

  it('no input: velocity unchanged (drift), position integrates v*dt', () => {
    const ship = makeShip();
    ship.velocity = { x: 3, y: -2, z: 5 };
    const input = createInputState();
    step(ship, input, 1);
    expect(ship.velocity).toEqual({ x: 3, y: -2, z: 5 });
    expect(ship.position.x).toBeCloseTo(3 * dt);
    expect(ship.position.y).toBeCloseTo(-2 * dt);
    expect(ship.position.z).toBeCloseTo(28 + 5 * dt);
  });
});

describe('ship brake', () => {
  it('Space brake decays as v0 * exp(-4t)', () => {
    const ship = makeShip();
    ship.velocity = { x: 10, y: 0, z: 0 };
    const input = createInputState();
    input.brake = true;
    const steps = 60; // 1 second
    step(ship, input, steps);
    expect(ship.velocity.x).toBeCloseTo(10 * Math.exp(-4), 6);
  });
});

describe('virtual cursor helpers', () => {
  it('applyAimDelta accumulates, mouse up increases aimY, clamps to unit circle', () => {
    const input = createInputState();
    applyAimDelta(input, 100, -100, 0.0025);
    expect(input.aimX).toBeCloseTo(0.25);
    expect(input.aimY).toBeCloseTo(0.25);
    applyAimDelta(input, 10000, 0, 0.0025);
    expect(Math.hypot(input.aimX, input.aimY)).toBeCloseTo(1, 10);
    expect(input.aimX).toBeGreaterThan(0.99);
  });

  it('rescaleAimAxis: deadzone, midpoint, and full deflection', () => {
    expect(rescaleAimAxis(0.05)).toBe(0);
    expect(rescaleAimAxis(-0.059)).toBe(0);
    expect(rescaleAimAxis(0.06)).toBeCloseTo(0);
    expect(rescaleAimAxis(0.53)).toBeCloseTo(0.5); // (0.53 - 0.06) / 0.94
    expect(rescaleAimAxis(-0.53)).toBeCloseTo(-0.5);
    expect(rescaleAimAxis(1)).toBe(1);
    expect(rescaleAimAxis(-1)).toBe(-1);
    expect(rescaleAimAxis(2)).toBe(1); // clamped
  });
});

describe('ship rotation', () => {
  it('aimX > 0 yaws right (forward gains +X) at yawRate', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 1;
    step(ship, input, 1);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.x).toBeCloseTo(Math.sin(DEFAULT_CONFIG.yawRate * dt));
    expect(fwd.z).toBeCloseTo(-Math.cos(DEFAULT_CONFIG.yawRate * dt));
  });

  it('aimY > 0 pitches up (forward gains +Y) at pitchRate', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimY = 1;
    step(ship, input, 1);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.y).toBeCloseTo(Math.sin(DEFAULT_CONFIG.pitchRate * dt));
    expect(fwd.z).toBeCloseTo(-Math.cos(DEFAULT_CONFIG.pitchRate * dt));
  });

  it('aimX = 0.53 turns at half yawRate (deadzone rescale)', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 0.53; // rescaled to 0.5
    step(ship, input, 1);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.x).toBeCloseTo(Math.sin(0.5 * DEFAULT_CONFIG.yawRate * dt));
  });

  it('deadzone: |aim| < 0.06 produces no turn', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 0.05;
    input.aimY = -0.05;
    step(ship, input, 10);
    expect(ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('full deflection for 1 s yaws by yawRate radians', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 1;
    step(ship, input, 60);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.x).toBeCloseTo(Math.sin(DEFAULT_CONFIG.yawRate), 4);
    expect(fwd.z).toBeCloseTo(-Math.cos(DEFAULT_CONFIG.yawRate), 4);
  });

  it('Q/E roll changes up vector, forward unchanged', () => {
    const ship = makeShip();
    const input = createInputState();
    input.rollRight = true;
    step(ship, input, 10);
    const up = createVec3();
    shipUp(up, ship);
    expect(up.x).toBeGreaterThan(0); // up tilts toward right
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd).toEqual({ x: 0, y: 0, z: -1 });
    const right = createVec3();
    shipRight(right, ship);
    expect(right.y).toBeLessThan(0);
  });

  it('auto-level reduces roll toward world-up and preserves forward', () => {
    const ship = makeShip();
    const input = createInputState();
    input.rollRight = true;
    step(ship, input, 20);
    const before = createVec3();
    shipUp(before, ship);
    expect(before.x).toBeGreaterThan(0.1);
    const fwdBefore = createVec3();
    shipForward(fwdBefore, ship);
    input.rollRight = false;
    input.autoLevel = true;
    step(ship, input, 60);
    const after = createVec3();
    shipUp(after, ship);
    expect(after.x).toBeLessThan(before.x);
    expect(after.y).toBeGreaterThan(before.y);
    const fwdAfter = createVec3();
    shipForward(fwdAfter, ship);
    expect(fwdAfter.x).toBeCloseTo(fwdBefore.x);
    expect(fwdAfter.y).toBeCloseTo(fwdBefore.y);
    expect(fwdAfter.z).toBeCloseTo(fwdBefore.z);
  });

  it('pitch after a 90° yaw still pitches up in world space', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 1;
    step(ship, input, 43); // ~90° yaw right (43 * yawRate * dt ≈ 1.57)
    const fwdAfterYaw = createVec3();
    shipForward(fwdAfterYaw, ship);
    expect(fwdAfterYaw.x).toBeGreaterThan(0.9);
    input.aimX = 0;
    input.aimY = 1; // pitch up
    step(ship, input, 1);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.y).toBeGreaterThan(0);
  });

  it('yaw after a 90° roll yaws about the rolled local up axis', () => {
    const ship = makeShip();
    const input = createInputState();
    input.rollRight = true;
    step(ship, input, 31); // ~90° roll
    input.rollRight = false;
    input.aimX = 1; // yaw right about local up (now pointing +X)
    step(ship, input, 1);
    const fwd = createVec3();
    shipForward(fwd, ship);
    expect(fwd.y).toBeLessThan(0);
  });

  it('orientation stays unit-norm after many steps', () => {
    const ship = makeShip();
    const input = createInputState();
    input.aimX = 0.8;
    input.aimY = -0.6;
    input.rollRight = true;
    step(ship, input, 600);
    const norm = Math.sqrt(ship.orientation.x ** 2 + ship.orientation.y ** 2 + ship.orientation.z ** 2 + ship.orientation.w ** 2);
    expect(norm).toBeCloseTo(1, 10);
  });
});

describe('autoSteerShip', () => {
  function steer(ship: ShipState, steps: number) {
    const scratch = createShipScratch();
    for (let i = 0; i < steps; i++) autoSteerShip(ship, dt, DEFAULT_CONFIG, scratch);
  }

  function distToSpawn(ship: ShipState): number {
    return Math.hypot(
      ship.position.x - DEFAULT_CONFIG.spawnPosition.x,
      ship.position.y - DEFAULT_CONFIG.spawnPosition.y,
      ship.position.z - DEFAULT_CONFIG.spawnPosition.z,
    );
  }

  it('converges to spawn position and identity orientation within the fanfare window', () => {
    const ship = makeShip();
    ship.position = { x: 20, y: -15, z: -10 };
    ship.velocity = { x: 30, y: 10, z: -20 };
    ship.orientation = { x: 0, y: 0.70710678, z: 0, w: 0.70710678 }; // 90 deg yaw
    steer(ship, Math.round(DEFAULT_CONFIG.fanfareDuration / dt));
    expect(distToSpawn(ship)).toBeLessThan(0.5);
    expect(Math.hypot(ship.velocity.x, ship.velocity.y, ship.velocity.z)).toBeLessThan(2);
    expect(ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('never enters the inner core from directly behind it', () => {
    const ship = makeShip();
    ship.position = { x: 0, y: 0, z: -40 };
    const scratch = createShipScratch();
    const hx = DEFAULT_CONFIG.arena.coreHalf.x + DEFAULT_CONFIG.arena.shipRadius;
    for (let i = 0; i < Math.round(DEFAULT_CONFIG.fanfareDuration / dt); i++) {
      autoSteerShip(ship, dt, DEFAULT_CONFIG, scratch);
      const inside = Math.abs(ship.position.x) < hx && Math.abs(ship.position.y) < hx && Math.abs(ship.position.z) < hx;
      expect(inside).toBe(false);
    }
    expect(distToSpawn(ship)).toBeLessThan(2);
  });

  it('escapes from resting on a core face and still arrives', () => {
    const ship = makeShip();
    ship.position = { x: 0, y: 0, z: -(DEFAULT_CONFIG.arena.coreHalf.z + DEFAULT_CONFIG.arena.shipRadius) };
    steer(ship, Math.round(DEFAULT_CONFIG.fanfareDuration / dt));
    expect(distToSpawn(ship)).toBeLessThan(2);
  });

  it('caps speed at autoSteerMaxSpeed', () => {
    const ship = makeShip();
    ship.position = { x: -38, y: -38, z: -38 };
    const scratch = createShipScratch();
    for (let i = 0; i < 30; i++) {
      autoSteerShip(ship, dt, DEFAULT_CONFIG, scratch);
      expect(Math.hypot(ship.velocity.x, ship.velocity.y, ship.velocity.z)).toBeLessThanOrEqual(DEFAULT_CONFIG.autoSteerMaxSpeed + 1e-9);
    }
  });

  it('is a no-op at spawn', () => {
    const ship = makeShip();
    steer(ship, 10);
    expect(ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('respawnShip', () => {
  it('resets to spawn, zero velocity, identity orientation', () => {
    const ship = makeShip();
    ship.position = { x: 1, y: 2, z: 3 };
    ship.velocity = { x: 5, y: 5, z: 5 };
    ship.orientation = { x: 0, y: 1, z: 0, w: 0 };
    ship.fireCooldown = 1;
    respawnShip(ship, DEFAULT_CONFIG);
    expect(ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(ship.fireCooldown).toBe(0);
  });

  it('pends spawn shield and clears shield flash', () => {
    const ship = makeShip();
    ship.spawnShieldTimer = 99;
    ship.spawnShieldPending = false;
    ship.shieldFlashTimer = 0.9;
    respawnShip(ship, DEFAULT_CONFIG);
    expect(ship.spawnShieldTimer).toBe(0);
    expect(ship.spawnShieldPending).toBe(true);
    expect(ship.shieldFlashTimer).toBe(0);
  });
});
