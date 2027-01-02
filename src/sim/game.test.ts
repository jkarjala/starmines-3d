import { describe, expect, it } from 'vitest';
import { WallFaceId } from './arena';
import { DEFAULT_CONFIG } from './config';
import { createSimState, debugAdvanceWave, resetSim, stepSim } from './game';
import { createInputState } from './input';
import { checkShipMineCollisions } from './mines';

const dt = DEFAULT_CONFIG.dt;

describe('createSimState', () => {
  it('spawn state', () => {
    const state = createSimState(DEFAULT_CONFIG);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(state.ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(state.ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(state.lasers.length).toBe(32);
    expect(state.lasers.every((l) => !l.active)).toBe(true);
    expect(state.mines.length).toBe(16);
    expect(state.mines.every((m) => !m.active)).toBe(true);
    expect(state.wave).toBe(0);
    expect(state.hull).toBe(3);
    expect(state.score).toBe(0);
    expect(state.gameOver).toBe(false);
    expect(state.time).toBe(0);
    expect(state.faces.length).toBe(12);
    expect(state.explosions.every((e) => e.id === 0)).toBe(true);
    expect(state.nextExplosionId).toBe(0);
    expect(typeof state.rng.next).toBe('function');
    expect(state.enemies.length).toBe(DEFAULT_CONFIG.enemyPoolSize);
    expect(state.enemies.every((e) => !e.active)).toBe(true);
    expect(state.enemyBolts.length).toBe(DEFAULT_CONFIG.enemyBoltPoolSize);
    expect(state.enemyBolts.every((b) => !b.active)).toBe(true);
  });

  it('resetSim spawns hunters from wave 5 and none before or on boss-only waves', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG, 3);
    expect(state.enemies.every((e) => !e.active)).toBe(true);
    resetSim(state, DEFAULT_CONFIG, 4);
    expect(state.enemies.every((e) => !e.active)).toBe(true);
    resetSim(state, DEFAULT_CONFIG, 5);
    const active = state.enemies.filter((e) => e.active);
    expect(active).toHaveLength(1);
    expect(active[0]!.kind).toBe('skirmisher');
    resetSim(state, DEFAULT_CONFIG, 16);
    expect(state.enemies.filter((e) => e.active)).toHaveLength(0);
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
    expect(state.faces[WallFaceId.OuterPosX]?.flash).toBeCloseTo(Math.exp(-3 * dt));
    // recordFlash reset flashAge to 0, then ageFlashes aged it once.
    expect(state.faces[WallFaceId.OuterPosX]?.flashAge).toBeCloseTo(dt);
    expect(state.faces[WallFaceId.OuterPosX]?.proximity).toBe(1);
    expect(state.time).toBeCloseTo(dt);
  });

  it('virtual cursor persists after step (position, not a delta)', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.aimX = 0.5;
    input.aimY = -0.3;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(input.aimX).toBe(0.5);
    expect(input.aimY).toBe(-0.3);
  });

  it('flash decays exp(-3dt) on a step without a bounce', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.faces[WallFaceId.OuterPosX]!.flash = 1;
    const input = createInputState();
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.flash).toBeCloseTo(Math.exp(-3 * dt));
  });

  it('flashAge ages on steps without a bounce and resets on a second bounce', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.locked = true;
    state.ship.position = { x: 39.0, y: 0, z: 0 };
    state.ship.velocity = { x: 20, y: 0, z: 0 };
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.flashAge).toBeCloseTo(dt);
    // Ship now moves away (-20), so the next step ages without a bounce.
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.flashAge).toBeCloseTo(2 * dt);
    // Force a second bounce: flashAge restarts from 0, then ages once.
    state.ship.position = { x: 39.0, y: 0, z: 0 };
    state.ship.velocity = { x: 20, y: 0, z: 0 };
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.OuterPosX]?.flashAge).toBeCloseTo(dt);
  });

  it('laser fires along input.aimDir while aimX steers the ship', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.aimX = 1; // yaw right
    input.aimDir = { x: 1, y: 0, z: 0 }; // gimbal direction (main.ts)
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    const laser = state.lasers[0];
    expect(laser?.active).toBe(true);
    expect(laser?.velocity).toEqual({ x: 90, y: 0, z: 0 });
    // The ship itself still rotated from the cursor (yaw right is a
    // negative rotation about local up, so orientation.y < 0).
    expect(state.ship.orientation.y).toBeLessThan(0);
  });

  it('resetSim restores spawn and clears lasers/score', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    state.score = 999;
    state.faces[WallFaceId.OuterPosX]!.flashAge = 0.3;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(state.lasers.every((l) => !l.active)).toBe(true);
    expect(state.score).toBe(0);
    expect(state.time).toBe(0);
    expect(state.flags.laserFired).toBe(false);
    expect(state.flags.wallBounceSpeed).toBe(0);
    expect(state.faces.every((f) => f.flashAge === 0)).toBe(true);
  });

  it('resetSim does not reset the monotonic explosion id counter', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.nextExplosionId = 7;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.nextExplosionId).toBe(7);
  });

  it('resetSim spawns wave 1 with 5 mines and full hull', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.hull = 1;
    state.gameOver = true;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
    expect(state.hull).toBe(3);
    expect(state.gameOver).toBe(false);
    expect(state.mines.filter((m) => m.active).length).toBe(5);
  });

  it('first step from createSimState spawns wave 1', () => {
    const state = createSimState(DEFAULT_CONFIG);
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
    expect(state.mines.filter((m) => m.active).length).toBe(5);
    expect(state.flags.waveCleared).toBe(true);
  });

  it('initial wave-1 spawn sets no spawn hold', () => {
    const state = createSimState(DEFAULT_CONFIG);
    expect(state.spawnHoldTimer).toBe(0);
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
    expect(state.spawnHoldTimer).toBe(0);
  });

  it('wave clear sets spawnHoldTimer to fanfareDuration', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    for (const mine of state.mines) mine.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(2);
    expect(state.spawnHoldTimer).toBe(DEFAULT_CONFIG.fanfareDuration);
  });

  it('fanfare lasts 2 seconds', () => {
    expect(DEFAULT_CONFIG.fanfareDuration).toBe(2);
  });

  it('wave clear auto-steers the ship to spawn over the fanfare', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.ship.position = { x: 20, y: 0, z: 0 };
    state.ship.velocity = { x: 10, y: 0, z: 0 };
    state.ship.orientation = { x: 0, y: 0.70710678, z: 0, w: 0.70710678 };
    for (const mine of state.mines) mine.active = false;
    const input = createInputState();
    input.forward = true; // player input must be ignored during the fanfare
    input.aimX = 1;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(2);
    expect(state.spawnHoldTimer).toBe(DEFAULT_CONFIG.fanfareDuration);
    for (let i = 0; i < Math.round(DEFAULT_CONFIG.fanfareDuration / dt); i++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    // 120 decrements of dt leave a ~1e-15 float residual.
    expect(state.spawnHoldTimer).toBeCloseTo(0, 10);
    expect(Math.hypot(state.ship.position.x, state.ship.position.y, state.ship.position.z - 28)).toBeLessThan(0.5);
    expect(state.ship.orientation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(input.aimX).toBe(0);
  });

  it('suppresses laser firing during the fanfare but not after', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    for (const mine of state.mines) mine.active = false;
    const input = createInputState();
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG); // wave clear, hold set
    for (let i = 0; i < Math.round(DEFAULT_CONFIG.fanfareDuration / dt); i++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    expect(state.lasers.every((l) => !l.active)).toBe(true);
    // Drain the ~1e-15 float residual so the next step is a normal step.
    for (let guard = 0; state.spawnHoldTimer > 0 && guard < 5; guard++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.lasers.some((l) => l.active)).toBe(true);
  });

  it('resetSim leaves spawnHoldTimer at 0', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.spawnHoldTimer = 5;
    resetSim(state, DEFAULT_CONFIG);
    expect(state.spawnHoldTimer).toBe(0);
    expect(state.wave).toBe(1);
  });

  it('wave-clear advances wave and spawns next wave', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
    for (const mine of state.mines) mine.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(2);
    expect(state.mines.filter((m) => m.active).length).toBe(6);
    expect(state.flags.waveCleared).toBe(true);
  });

  it('no wave-clear while mines remain active', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
    expect(state.flags.waveCleared).toBe(false);
  });

  it('laser-mine kill via stepSim scores and sets minesDestroyed', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    // Park a mine directly ahead of the nose and fire.
    const mine = state.mines[0];
    expect(mine).toBeDefined();
    if (!mine) return;
    mine.position = { x: 0, y: 0, z: 20 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    const input = createInputState();
    input.firing = true;
    // Laser spawns at z=26 moving -Z at 90 u/s; it reaches the mine
    // (radius 1.6) within a few steps.
    for (let i = 0; i < 10 && mine.active; i++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    expect(mine.active).toBe(false);
    expect(state.score).toBe(100);
  });

  it('ship-mine hit via stepSim costs hull and enters death sequence', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.spawnShieldTimer = 0;
    state.ship.spawnShieldPending = false;
    mine.position = { x: 0, y: 0, z: 28 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.hull).toBe(2);
    expect(state.flags.shipHitMine).toBe(true);
    expect(mine.active).toBe(false);
    expect(state.dying).toBe(true);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
  });

  it('death sequence holds the ship, then respawns after deathDelay', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.ship.position = { x: 20, y: 0, z: 0 };
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.spawnShieldTimer = 0;
    state.ship.spawnShieldPending = false;
    mine.position = { x: 20.5, y: 0, z: 0 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.dying).toBe(true);
    expect(state.ship.position).toEqual({ x: 20, y: 0, z: 0 });
    // Still dying (and held) one step before the delay elapses.
    for (let i = 0; i < Math.floor(DEFAULT_CONFIG.deathDelay / dt) - 1; i++) {
      stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    }
    expect(state.dying).toBe(true);
    expect(state.ship.position).toEqual({ x: 20, y: 0, z: 0 });
    // Run out the timer (floating-point accumulation may need one extra step).
    for (let guard = 0; state.dying && guard < 200; guard++) {
      stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    }
    expect(state.dying).toBe(false);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    expect(state.ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(state.gameOver).toBe(false);
  });

  it('death sequence with hull 0 ends in gameOver after respawn', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.hull = 1;
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.spawnShieldTimer = 0;
    state.ship.spawnShieldPending = false;
    mine.position = { x: 0, y: 0, z: 28 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.dying).toBe(true);
    expect(state.gameOver).toBe(false);
    for (let guard = 0; state.dying && guard < 200; guard++) {
      stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    }
    expect(state.dying).toBe(false);
    expect(state.gameOver).toBe(true);
  });

  it('recomputes face proximity from the spawn point on the final respawn', () => {
    // Death 2 units off the +Z core face: the last normal step leaves
    // CorePosZ proximity near 1. The respawn teleport must not leave it
    // frozen at the death point, or the game-over face stays blown out
    // (stepSim's gameOver early return never recomputes it).
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.hull = 1;
    state.ship.position = { x: 0, y: 0, z: 12 };
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.spawnShieldTimer = 0;
    state.ship.spawnShieldPending = false;
    mine.position = { x: 0, y: 0, z: 12 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.dying).toBe(true);
    expect(state.faces[WallFaceId.CorePosZ]?.proximity).toBeGreaterThan(0.9);
    for (let guard = 0; state.dying && guard < 200; guard++) {
      stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    }
    expect(state.dying).toBe(false);
    expect(state.gameOver).toBe(true);
    expect(state.ship.position).toEqual({ x: 0, y: 0, z: 28 });
    // Spawn gap to the +Z face is 16.8 > warningRange (12): no glow.
    expect(state.faces[WallFaceId.CorePosZ]?.proximity).toBe(0);
    // A further gameOver step keeps the spawn-point proximity (no freeze
    // at the death point, and no stale value is resurrected).
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.faces[WallFaceId.CorePosZ]?.proximity).toBe(0);
  });

  it('flags laserFired only on a firing step and wallBounceSpeed on a bounce', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const input = createInputState();
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.flags.laserFired).toBe(false);
    expect(state.flags.wallBounceSpeed).toBe(0);

    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.flags.laserFired).toBe(true);

    input.firing = false;
    state.ship.position = { x: 39.0, y: 0, z: 0 };
    state.ship.velocity = { x: 20, y: 0, z: 0 };
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(state.flags.laserFired).toBe(false);
    expect(state.flags.wallBounceSpeed).toBeCloseTo(20);
  });

  it('resetSim with startWave spawns that wave', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG, 3);
    expect(state.wave).toBe(3);
    expect(state.mines.filter((m) => m.active).length).toBe(8); // getWaveSpec wave 3
    expect(state.spawnHoldTimer).toBe(DEFAULT_CONFIG.fanfareDuration);
  });

  it('resetSim clamps startWave to at least 1', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG, 0);
    expect(state.wave).toBe(1);
    expect(state.spawnHoldTimer).toBe(0);
  });

  it('debugAdvanceWave spawns the next wave immediately', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    debugAdvanceWave(state, DEFAULT_CONFIG);
    expect(state.wave).toBe(2);
    expect(state.mines.filter((m) => m.active).length).toBe(6);
    expect(state.spawnHoldTimer).toBe(DEFAULT_CONFIG.fanfareDuration);
    expect(state.flags.waveCleared).toBe(true);
  });

  it('debugAdvanceWave is a no-op on game over', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.gameOver = true;
    debugAdvanceWave(state, DEFAULT_CONFIG);
    expect(state.wave).toBe(1);
  });

  it('god mode destroys the mine without damaging the ship', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.position = { x: 0, y: 0, z: 28 };
    mine.velocity = { x: 0, y: 0, z: 0 };
    state.ship.velocity = { x: 5, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG, { enabled: true, startWave: 1, god: true, dual: false });
    expect(mine.active).toBe(false);
    expect(state.hull).toBe(3);
    expect(state.dying).toBe(false);
    expect(state.ship.velocity).toEqual({ x: 5, y: 0, z: 0 });
    expect(state.flags.shipHitMine).toBe(true);
  });

  it('dual mode fires twin bolts with no overcharge timer', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    const input = createInputState();
    input.firing = true;
    stepSim(state, input, dt, DEFAULT_CONFIG, { enabled: true, startWave: 1, god: false, dual: true });
    expect(state.overchargeTimer).toBe(0);
    expect(state.lasers.filter((l) => l.active).length).toBe(2);
  });

  it('stepSim is a no-op (except flag clear) when gameOver', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    state.gameOver = true;
    const posBefore = { ...state.ship.position };
    const timeBefore = state.time;
    state.flags.minesDestroyed = 99;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.ship.position).toEqual(posBefore);
    expect(state.time).toBe(timeBefore);
    expect(state.flags.minesDestroyed).toBe(0);
  });
});

describe('spawn shield', () => {
  it('resetSim pends the shield; first step arms it and a mine at the spawn point is consumed with no hull loss', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    expect(state.ship.spawnShieldTimer).toBe(0);
    expect(state.ship.spawnShieldPending).toBe(true);
    const mine = state.mines[0];
    if (!mine) return;
    mine.position = { ...DEFAULT_CONFIG.spawnPosition };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(mine.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(state.dying).toBe(false);
    expect(state.flags.shipHitMine).toBe(true);
    expect(state.explosions.filter((e) => e.active)).toHaveLength(0);
    // Flash is set by damageShip, then decayed once by stepSim.
    expect(state.ship.shieldFlashTimer).toBeCloseTo(DEFAULT_CONFIG.spawnShieldFlashDuration - dt);
    expect(state.ship.spawnShieldTimer).toBeCloseTo(DEFAULT_CONFIG.spawnShieldDuration - dt);
  });

  it('spawn shield stays pending during the spawn hold, then arms and ticks', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG, 10);
    debugAdvanceWave(state, DEFAULT_CONFIG);
    expect(state.wave).toBe(11);
    expect(state.ship.spawnShieldTimer).toBe(0);
    expect(state.ship.spawnShieldPending).toBe(true);
    expect(state.spawnHoldTimer).toBe(DEFAULT_CONFIG.fanfareDuration);
    const input = createInputState();
    for (let i = 0; i < 60; i++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    expect(state.ship.spawnShieldTimer).toBe(0);
    expect(state.ship.spawnShieldPending).toBe(true);
    for (let i = 0; i < 61; i++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    expect(state.ship.spawnShieldTimer).toBeLessThan(DEFAULT_CONFIG.spawnShieldDuration);
    expect(state.ship.spawnShieldTimer).toBeGreaterThan(1.9);
    expect(state.ship.spawnShieldPending).toBe(false);
  });

  it('expired shield lets a mine at the ship cost hull and enter the death sequence', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    // Park the two remaining active mines far from the ship so the drain
    // loop cannot be interrupted by a stray hit (which would freeze the
    // shield decrement in the dying branch); other mines stay inactive.
    // A second active mine also prevents the final hit from counting as
    // a wave clear, which would respawn the pool.
    const mine = state.mines[0];
    const decoy = state.mines[1];
    if (!mine || !decoy) return;
    for (const m of state.mines) {
      if (m !== mine && m !== decoy) m.active = false;
    }
    for (const parked of [mine, decoy]) {
      parked.active = true;
      parked.position = { x: 0, y: 0, z: -28 };
      parked.velocity = { x: 0, y: 0, z: 0 };
    }
    const input = createInputState();
    // Arm the pending shield first (mines parked far, safe); the guard
    // loop below then drains it as before.
    stepSim(state, input, dt, DEFAULT_CONFIG);
    for (let guard = 0; state.ship.spawnShieldTimer > 0 && guard < 300; guard++) {
      stepSim(state, input, dt, DEFAULT_CONFIG);
    }
    expect(state.ship.spawnShieldTimer).toBeLessThanOrEqual(0);
    expect(state.dying).toBe(false);
    mine.position = { ...state.ship.position };
    mine.velocity = { x: 0, y: 0, z: 0 };
    stepSim(state, input, dt, DEFAULT_CONFIG);
    expect(mine.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
    expect(state.dying).toBe(true);
    expect(state.deathTimer).toBeCloseTo(DEFAULT_CONFIG.deathDelay);
    expect(state.flags.shipHitMine).toBe(true);
  });

  it('death respawn pends the spawn shield, armed on the next step', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.position = { ...state.ship.position };
    mine.velocity = { x: 0, y: 0, z: 0 };
    // Direct call bypasses stepSim's shieldActive computation (defaults
    // to unshielded), so the hit kills as before.
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(mine.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull - 1);
    expect(state.dying).toBe(true);
    for (let guard = 0; state.dying && guard < 200; guard++) {
      stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    }
    expect(state.dying).toBe(false);
    expect(state.ship.position).toEqual({ ...DEFAULT_CONFIG.spawnPosition });
    expect(state.ship.spawnShieldPending).toBe(true);
    expect(state.ship.spawnShieldTimer).toBe(0);
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
    expect(state.ship.spawnShieldPending).toBe(false);
    expect(state.ship.spawnShieldTimer).toBeCloseTo(DEFAULT_CONFIG.spawnShieldDuration - dt);
  });
});

describe('wave layout determinism', () => {
  function mineLayout(state: ReturnType<typeof createSimState>) {
    return state.mines
      .filter((m) => m.active)
      .map((m) => ({
        position: { ...m.position },
        velocity: { ...m.velocity },
        bobAxis: { ...m.bobAxis },
        bobPhase: m.bobPhase,
        radius: m.radius,
        isGoldCarrier: m.isGoldCarrier,
        spawnAge: m.spawnAge,
      }));
  }

  function advanceWave(state: ReturnType<typeof createSimState>): void {
    for (const mine of state.mines) mine.active = false;
    stepSim(state, createInputState(), dt, DEFAULT_CONFIG);
  }

  it('resetSim to wave 3 matches a natural run from wave 1', () => {
    const debugState = createSimState(DEFAULT_CONFIG);
    resetSim(debugState, DEFAULT_CONFIG, 3);

    const naturalState = createSimState(DEFAULT_CONFIG);
    resetSim(naturalState, DEFAULT_CONFIG, 1);
    advanceWave(naturalState);
    expect(naturalState.wave).toBe(2);
    advanceWave(naturalState);
    expect(naturalState.wave).toBe(3);

    expect(mineLayout(naturalState)).toEqual(mineLayout(debugState));
  });

  it('wave 3 layout is independent of ship position at advance', () => {
    const debugState = createSimState(DEFAULT_CONFIG);
    resetSim(debugState, DEFAULT_CONFIG, 3);

    const naturalState = createSimState(DEFAULT_CONFIG);
    resetSim(naturalState, DEFAULT_CONFIG, 1);
    advanceWave(naturalState);
    expect(naturalState.wave).toBe(2);
    naturalState.ship.position = { x: 20, y: 0, z: 0 };
    advanceWave(naturalState);
    expect(naturalState.wave).toBe(3);

    expect(mineLayout(naturalState)).toEqual(mineLayout(debugState));
  });

  it('successive resetSim calls to the same wave produce identical layouts', () => {
    const state = createSimState(DEFAULT_CONFIG);
    resetSim(state, DEFAULT_CONFIG, 3);
    const first = mineLayout(state);
    resetSim(state, DEFAULT_CONFIG, 3);
    expect(mineLayout(state)).toEqual(first);
  });
});
