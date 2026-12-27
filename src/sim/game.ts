import { collideArenaSphere, computeProximity, createWallFaces } from './arena';
import type { WallFaceState } from './arena';
import type { SimConfig } from './config';
import { createInputState } from './input';
import type { InputState } from './input';
import { createLasers, updateLasers } from './lasers';
import type { Laser } from './lasers';
import { checkLaserMineCollisions, checkShipMineCollisions, createMines, spawnWave, updateMines } from './mines';
import type { Mine } from './mines';
import { createRng } from './rng';
import type { Rng } from './rng';
import { createShipScratch, integrateShip, respawnShip } from './ship';
import type { ShipScratch, ShipState } from './ship';
import type { Quat } from './quat';
import type { Vec3 } from './vec3';

export interface SimScratch {
  ship: ShipScratch;
  tmpVec: Vec3;
  tmpVec2: Vec3;
  tmpQuat: Quat;
}

export interface StepFlags {
  shipHitMine: boolean;
  minesDestroyed: number;
  waveCleared: boolean;
}

// One-shot render cue recorded by collisions and consumed by the
// particle renderer (first inactive slot; overwrites slot 0 when full).
// `position` is the pre-respawn ship position for 'ship' events.
// `velocity` is the exploding object's velocity at the moment of the
// hit (mine drift for 'mine', ship velocity before it is zeroed for
// 'ship'), so particles inherit the source's motion.
export interface ExplosionEvent {
  active: boolean;
  kind: 'mine' | 'ship';
  position: Vec3;
  velocity: Vec3;
}

export function createExplosions(poolSize: number): ExplosionEvent[] {
  const explosions: ExplosionEvent[] = [];
  for (let i = 0; i < poolSize; i++) {
    explosions.push({ active: false, kind: 'mine', position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
  }
  return explosions;
}

export interface SimState {
  ship: ShipState;
  lasers: Laser[];
  mines: Mine[];
  explosions: ExplosionEvent[];
  faces: WallFaceState[];
  score: number;
  wave: number;
  hull: number;
  gameOver: boolean;
  dying: boolean; // ship destroyed; held at the impact point until deathTimer expires
  deathTimer: number;
  time: number;
  flags: StepFlags;
  scratch: SimScratch;
  rng: Rng;
}

export function createSimState(config: SimConfig): SimState {
  const state: SimState = {
    ship: {
      position: { x: config.spawnPosition.x, y: config.spawnPosition.y, z: config.spawnPosition.z },
      velocity: { x: 0, y: 0, z: 0 },
      orientation: { x: config.spawnOrientation.x, y: config.spawnOrientation.y, z: config.spawnOrientation.z, w: config.spawnOrientation.w },
      fireCooldown: 0,
      alive: true,
    },
    lasers: createLasers(config.laserPoolSize),
    mines: createMines(config.minePoolSize),
    explosions: createExplosions(config.explosionPoolSize),
    faces: createWallFaces(),
    score: 0,
    wave: 0,
    hull: config.startHull,
    gameOver: false,
    dying: false,
    deathTimer: 0,
    time: 0,
    flags: { shipHitMine: false, minesDestroyed: 0, waveCleared: false },
    scratch: {
      ship: createShipScratch(),
      tmpVec: { x: 0, y: 0, z: 0 },
      tmpVec2: { x: 0, y: 0, z: 0 },
      tmpQuat: { x: 0, y: 0, z: 0, w: 1 },
    },
    rng: createRng(12345),
  };
  return state;
}

export function resetSim(state: SimState, config: SimConfig): void {
  respawnShip(state.ship, config);
  for (let i = 0; i < state.lasers.length; i++) {
    const laser = state.lasers[i];
    if (laser) {
      laser.active = false;
      laser.life = 0;
    }
  }
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (mine) {
      mine.active = false;
      mine.velocity.x = 0;
      mine.velocity.y = 0;
      mine.velocity.z = 0;
    }
  }
  for (let i = 0; i < state.explosions.length; i++) {
    const explosion = state.explosions[i];
    if (explosion) explosion.active = false;
  }
  state.score = 0;
  state.wave = 1;
  state.hull = config.startHull;
  state.gameOver = false;
  state.dying = false;
  state.deathTimer = 0;
  state.time = 0;
  state.flags.shipHitMine = false;
  state.flags.minesDestroyed = 0;
  state.flags.waveCleared = false;
  for (let i = 0; i < state.faces.length; i++) {
    const face = state.faces[i];
    if (face) {
      face.flash = 0;
      face.proximity = 0;
    }
  }
  // Spawn wave 1 from the ship's fresh spawn position. The rng is
  // intentionally not reseeded: successive resets produce different
  // layouts, while tests can replace state.rng for determinism.
  spawnWave(state, config);
}

export function stepSim(state: SimState, input: InputState, dt: number, config: SimConfig): void {
  state.flags.shipHitMine = false;
  state.flags.minesDestroyed = 0;
  state.flags.waveCleared = false;

  // Death sequence: hold the ship at the impact point (camera stays
  // focused on the explosion) until deathTimer expires, then respawn.
  // Mines keep drifting; ship/laser input and collisions are suspended.
  if (state.dying) {
    state.deathTimer -= dt;
    updateMines(state, dt, config);
    if (state.deathTimer <= 0) {
      respawnShip(state.ship, config);
      state.dying = false;
      state.deathTimer = 0;
      if (state.hull <= 0) state.gameOver = true;
    }
    state.time += dt;
    return;
  }

  if (state.gameOver) return;

  integrateShip(state.ship, input, dt, config, state.scratch.ship);
  collideArenaSphere(state.ship.position, state.ship.velocity, config.arena.shipRadius, config.arena, state.faces);
  updateLasers(state, input, dt, config);
  updateMines(state, dt, config);
  checkLaserMineCollisions(state, config);
  checkShipMineCollisions(state, config);
  // Wave clear: every mine inactive (and not game over) advances to
  // the next wave. This also spawns wave 1 on the first step from a
  // fresh createSimState (wave 0, empty pool); resetSim already
  // spawns wave 1, so it does not retrigger while mines are active.
  let anyMineActive = false;
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (mine && mine.active) {
      anyMineActive = true;
      break;
    }
  }
  if (!state.gameOver && state.mines.length > 0 && !anyMineActive) {
    state.wave += 1;
    spawnWave(state, config);
    state.flags.waveCleared = true;
  }

  const decay = Math.exp(-6.0 * dt);
  for (let i = 0; i < state.faces.length; i++) {
    const face = state.faces[i];
    if (face) face.flash *= decay;
  }

  computeProximity(state.ship.position, config.arena.shipRadius, config.arena, state.faces);
  state.time += dt;
  // The virtual cursor (aimX/aimY) persists across steps: it is a
  // position, not a per-frame delta, so it is not cleared here.
}

// Re-exported for convenience in tests / main wiring.
export { createInputState };
