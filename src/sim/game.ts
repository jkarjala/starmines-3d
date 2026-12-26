import { collideArenaSphere, computeProximity, createWallFaces } from './arena';
import type { WallFaceState } from './arena';
import type { SimConfig } from './config';
import { createInputState } from './input';
import type { InputState } from './input';
import { createLasers, updateLasers } from './lasers';
import type { Laser } from './lasers';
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

export interface SimState {
  ship: ShipState;
  lasers: Laser[];
  // M1: empty. M2 replaces this with Mine[].
  mines: never[];
  faces: WallFaceState[];
  score: number;
  wave: number;
  hull: number;
  gameOver: boolean;
  time: number;
  flags: StepFlags;
  scratch: SimScratch;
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
    mines: [],
    faces: createWallFaces(),
    score: 0,
    wave: 0,
    hull: config.startHull,
    gameOver: false,
    time: 0,
    flags: { shipHitMine: false, minesDestroyed: 0, waveCleared: false },
    scratch: {
      ship: createShipScratch(),
      tmpVec: { x: 0, y: 0, z: 0 },
      tmpVec2: { x: 0, y: 0, z: 0 },
      tmpQuat: { x: 0, y: 0, z: 0, w: 1 },
    },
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
  state.score = 0;
  state.wave = 0;
  state.hull = config.startHull;
  state.gameOver = false;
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
}

export function stepSim(state: SimState, input: InputState, dt: number, config: SimConfig): void {
  state.flags.shipHitMine = false;
  state.flags.minesDestroyed = 0;
  state.flags.waveCleared = false;

  if (state.gameOver) return;

  integrateShip(state.ship, input, dt, config, state.scratch.ship);
  collideArenaSphere(state.ship.position, state.ship.velocity, config.arena.shipRadius, config.arena, state.faces);
  updateLasers(state, input, dt, config);

  const decay = Math.exp(-6.0 * dt);
  for (let i = 0; i < state.faces.length; i++) {
    const face = state.faces[i];
    if (face) face.flash *= decay;
  }

  computeProximity(state.ship.position, config.arena.shipRadius, config.arena, state.faces);
  state.time += dt;
  input.mouseDX = 0;
  input.mouseDY = 0;
}

// Re-exported for convenience in tests / main wiring.
export { createInputState };
