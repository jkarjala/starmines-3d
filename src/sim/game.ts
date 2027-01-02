import { collideArenaSphere, computeProximity, createWallFaces } from './arena';
import type { BounceReport, WallFaceState } from './arena';
import type { SimConfig } from './config';
import { createInputState } from './input';
import type { InputState } from './input';
import { createLasers, updateLasers } from './lasers';
import type { Laser } from './lasers';
import {
  checkEnemyBoltMineCollisions,
  checkEnemyBoltShipCollisions,
  checkHunterMineCollisions,
  checkLaserBoltCollisions,
  checkLaserHunterCollisions,
  checkShipHunterCollisions,
  createEnemies,
  createEnemyBolts,
  spawnHunters,
  updateEnemies,
} from './enemies';
import type { Enemy, EnemyBolt } from './enemies';
import { checkLaserMineCollisions, checkShipMineCollisions, createMines, seedWaveRng, spawnWave, updateMines } from './mines';
import type { Mine } from './mines';
import {
  checkLaserBossCollisions,
  checkLaserLaunchedMineCollisions,
  checkLaunchedMineShipCollisions,
  createBoss,
  spawnBoss,
  updateBoss,
} from './boss';
import type { Boss } from './boss';
import { checkLaserPodCollisions, createPickups, updatePickups } from './pickups';
import type { Pickup, PickupReward } from './pickups';
import type { DebugOptions } from './debug';
import { createRng } from './rng';
import type { Rng } from './rng';
import { autoSteerShip, createShipScratch, integrateShip, respawnShip } from './ship';
import type { ShipScratch, ShipState } from './ship';
import type { Quat } from './quat';
import type { Vec3 } from './vec3';

export interface SimScratch {
  ship: ShipScratch;
  tmpVec: Vec3;
  tmpVec2: Vec3;
  tmpVec3: Vec3;
  tmpVec4: Vec3;
  tmpQuat: Quat;
  tmpQuat2: Quat;
  bounce: BounceReport;
}

export interface StepFlags {
  shipHitMine: boolean;
  minesDestroyed: number;
  waveCleared: boolean;
  // One-shot cues for the audio layer, reset at the top of stepSim:
  // a laser spawned this step, and the ship's largest wall/core
  // impact speed this step (0 when the ship did not bounce).
  laserFired: boolean;
  wallBounceSpeed: number;
  pickupCollected: PickupReward | null;
  pickupViaLaser: boolean;
  enemyBoltFired: boolean;
  enemyBoltPosition: Vec3;
}

// One-shot render cue recorded by collisions and consumed by the
// particle renderer (first inactive slot; overwrites slot 0 when full).
// `position` is the pre-respawn ship position for 'ship' events.
// `velocity` is the exploding object's velocity at the moment of the
// hit (mine drift for 'mine', ship velocity before it is zeroed for
// 'ship'), so particles inherit the source's motion.
export interface ExplosionEvent {
  active: boolean;
  // Monotonic id assigned when the event is spawned (first spawn is
  // 1; 0 = never spawned). Lets consumers detect a fresh event even
  // when a pool slot is overwritten while still active.
  id: number;
  kind: 'mine' | 'ship' | 'hunter' | 'boss';
  position: Vec3;
  velocity: Vec3;
}

export function createExplosions(poolSize: number): ExplosionEvent[] {
  const explosions: ExplosionEvent[] = [];
  for (let i = 0; i < poolSize; i++) {
    explosions.push({ active: false, id: 0, kind: 'mine', position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
  }
  return explosions;
}

export interface SimState {
  ship: ShipState;
  lasers: Laser[];
  mines: Mine[];
  enemies: Enemy[];
  enemyBolts: EnemyBolt[];
  boss: Boss;
  pickups: Pickup[];
  overchargeTimer: number;
  overchargePickups: number;
  lastPickupReward: PickupReward | null;
  lastPickupTime: number;
  lastPickupFullHullBonus: boolean;
  explosions: ExplosionEvent[];
  faces: WallFaceState[];
  score: number;
  wave: number;
  spawnHoldTimer: number; // seconds remaining before newly spawned mines may grow (fanfare hold / auto-steer window)
  hull: number;
  gameOver: boolean;
  dying: boolean; // ship destroyed; held at the impact point until deathTimer expires
  deathTimer: number;
  time: number;
  flags: StepFlags;
  scratch: SimScratch;
  rng: Rng;
  // Next explosion id to assign; monotonic for the state's lifetime
  // (not reset by resetSim) so ids never repeat.
  nextExplosionId: number;
}

export function createSimState(config: SimConfig): SimState {
  const state: SimState = {
    ship: {
      position: { x: config.spawnPosition.x, y: config.spawnPosition.y, z: config.spawnPosition.z },
      velocity: { x: 0, y: 0, z: 0 },
      orientation: { x: config.spawnOrientation.x, y: config.spawnOrientation.y, z: config.spawnOrientation.z, w: config.spawnOrientation.w },
      fireCooldown: 0,
      alive: true,
      spawnShieldTimer: 0,
      spawnShieldPending: false,
      shieldFlashTimer: 0,
    },
    lasers: createLasers(config.laserPoolSize),
    mines: createMines(config.minePoolSize),
    enemies: createEnemies(config.enemyPoolSize),
    enemyBolts: createEnemyBolts(config.enemyBoltPoolSize),
    boss: createBoss(config),
    pickups: createPickups(config.pickupPoolSize),
    overchargeTimer: 0,
    overchargePickups: 0,
    lastPickupReward: null,
    lastPickupTime: 0,
    lastPickupFullHullBonus: false,
    explosions: createExplosions(config.explosionPoolSize),
    faces: createWallFaces(),
    score: 0,
    wave: 0,
    spawnHoldTimer: 0,
    hull: config.startHull,
    gameOver: false,
    dying: false,
    deathTimer: 0,
    time: 0,
    flags: { shipHitMine: false, minesDestroyed: 0, waveCleared: false, laserFired: false, wallBounceSpeed: 0, pickupCollected: null, pickupViaLaser: false, enemyBoltFired: false, enemyBoltPosition: { x: 0, y: 0, z: 0 } },
    scratch: {
      ship: createShipScratch(),
      tmpVec: { x: 0, y: 0, z: 0 },
      tmpVec2: { x: 0, y: 0, z: 0 },
      tmpVec3: { x: 0, y: 0, z: 0 },
      tmpVec4: { x: 0, y: 0, z: 0 },
      tmpQuat: { x: 0, y: 0, z: 0, w: 1 },
      tmpQuat2: { x: 0, y: 0, z: 0, w: 1 },
      bounce: { speed: 0 },
    },
    rng: createRng(config.initialSeed),
    nextExplosionId: 0,
  };
  return state;
}

// startWave is the debug "#debug=N" entry point (default 1); waves
// >= 2 get the same fanfare growth hold as a normal wave advance.
export function resetSim(state: SimState, config: SimConfig, startWave = 1): void {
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
      mine.isGoldCarrier = false;
      mine.velocity.x = 0;
      mine.velocity.y = 0;
      mine.velocity.z = 0;
    }
  }
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (enemy) enemy.active = false;
  }
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (bolt) {
      bolt.active = false;
      bolt.life = 0;
    }
  }
  for (let i = 0; i < state.pickups.length; i++) {
    const pod = state.pickups[i];
    if (pod) {
      pod.active = false;
      pod.pulling = false;
      pod.age = 0;
    }
  }
  state.overchargeTimer = 0;
  state.overchargePickups = 0;
  state.lastPickupReward = null;
  state.lastPickupTime = 0;
  state.lastPickupFullHullBonus = false;
  for (let i = 0; i < state.explosions.length; i++) {
    const explosion = state.explosions[i];
    if (explosion) explosion.active = false;
  }
  state.score = 0;
  state.wave = Math.max(1, Math.floor(startWave));
  state.spawnHoldTimer = state.wave >= 2 ? config.fanfareDuration : 0;
  state.hull = config.startHull;
  state.gameOver = false;
  state.dying = false;
  state.deathTimer = 0;
  state.time = 0;
  state.flags.shipHitMine = false;
  state.flags.minesDestroyed = 0;
  state.flags.waveCleared = false;
  state.flags.laserFired = false;
  state.flags.wallBounceSpeed = 0;
  state.flags.pickupCollected = null;
  state.flags.pickupViaLaser = false;
  state.flags.enemyBoltFired = false;
  state.flags.enemyBoltPosition.x = 0;
  state.flags.enemyBoltPosition.y = 0;
  state.flags.enemyBoltPosition.z = 0;
  for (let i = 0; i < state.faces.length; i++) {
    const face = state.faces[i];
    if (face) {
      face.flash = 0;
      face.flashAge = 0;
      face.proximity = 0;
      face.flashPoint.x = 0;
      face.flashPoint.y = 0;
      face.flashPoint.z = 0;
      face.laserFlash = 0;
      face.laserFlashPoint.x = 0;
      face.laserFlashPoint.y = 0;
      face.laserFlashPoint.z = 0;
    }
  }
  // Reseed from the start wave (set above) so the layout is identical
  // to wave N reached by playing from the beginning.
  seedWaveRng(state, config);
  spawnWave(state, config);
  spawnHunters(state, config);
  spawnBoss(state, config);
}

function ageFlashes(state: SimState, dt: number, config: SimConfig): void {
  // Ship flash decays slower than the laser cell flash: the ripple is
  // a soft gradient on 1px lines, so it needs more time to be seen
  // than the laser's binary single-cell flash.
  const flashDecay = Math.exp(-3.0 * dt);
  const laserDecay = Math.exp(-6.0 * dt);
  // Age until the ripple fade envelope exp(-rippleFadeRate * age) drops
  // below 1%, well past the front reaching flashRadius, so the ripple
  // fades out instead of being cut off at the rim. Fall back to rim age
  // plus a second when there is no fade (fadeRate <= 0).
  const maxAge = config.arena.rippleFadeRate > 0
    ? Math.log(100) / config.arena.rippleFadeRate
    : config.arena.flashRadius / config.arena.rippleSpeed + 1;
  for (let i = 0; i < state.faces.length; i++) {
    const face = state.faces[i];
    if (face) {
      face.flash *= flashDecay;
      face.laserFlash *= laserDecay;
      if (face.flashAge < maxAge) face.flashAge += dt;
    }
  }
}

// Debug flags (see sim/debug.ts): god = mine hits never damage the
// ship; dual = twin bolts permanently. Omitted = normal play.
export function stepSim(state: SimState, input: InputState, dt: number, config: SimConfig, debug?: DebugOptions): void {
  state.flags.shipHitMine = false;
  state.flags.minesDestroyed = 0;
  state.flags.waveCleared = false;
  state.flags.laserFired = false;
  state.flags.wallBounceSpeed = 0;
  state.flags.pickupCollected = null;
  state.flags.pickupViaLaser = false;
  state.flags.enemyBoltFired = false;

  // Death sequence: hold the ship at the impact point (camera stays
  // focused on the explosion) until deathTimer expires, then respawn.
  // Mines keep drifting; ship/laser input and collisions are suspended.
  if (state.dying) {
    state.deathTimer -= dt;
    updateMines(state, dt, config);
    updateEnemies(state, dt, config);
    updateBoss(state, dt, config);
    checkHunterMineCollisions(state, config);
    checkEnemyBoltMineCollisions(state, config);
    updatePickups(state, dt, config);
    ageFlashes(state, dt, config);
    if (state.deathTimer <= 0) {
      respawnShip(state.ship, config);
      state.dying = false;
      state.deathTimer = 0;
      if (state.hull <= 0) state.gameOver = true;
      // respawnShip teleports the ship to the spawn point, but the faces
      // still carry proximity measured at the death point (this branch
      // returns before the normal path's computeProximity, and the
      // gameOver early return below would skip it forever, leaving the
      // core face glowing as if the ship were still against it).
      computeProximity(state.ship.position, config.arena.shipRadius, config.arena, state.faces);
    }
    state.time += dt;
    return;
  }

  if (state.gameOver) return;

  // Fanfare auto-steer: while the wave-clear hold runs (spawnHoldTimer
  // is set at the end of the clearing step and decremented in
  // updateMines below), fly the ship back to the spawn position and
  // orientation instead of integrating player input, and suppress new
  // laser spawns (in-flight lasers still fly). The path detours
  // around the inner core, so no wall bounce is needed this step.
  const autoSteering = state.spawnHoldTimer > 0;
  if (autoSteering) {
    input.aimX = 0;
    input.aimY = 0;
    autoSteerShip(state.ship, dt, config, state.scratch.ship);
    state.scratch.bounce.speed = 0;
  } else {
    integrateShip(state.ship, input, dt, config, state.scratch.ship);
    state.scratch.bounce.speed = 0;
    collideArenaSphere(state.ship.position, state.ship.velocity, config.arena.shipRadius, config.arena, state.faces, state.scratch.bounce);
  }
  state.flags.wallBounceSpeed = state.scratch.bounce.speed;
  if (state.overchargeTimer > 0) {
    state.overchargeTimer = Math.max(0, state.overchargeTimer - dt);
  }
  updateLasers(state, input, dt, config, debug?.dual ?? false, autoSteering);
  updateMines(state, dt, config);
  updateEnemies(state, dt, config);
  updateBoss(state, dt, config);
  // Arm a pending spawn shield only once the spawn hold has expired.
  // updateMines above has already decremented spawnHoldTimer (clamping
  // to 0 on the crossing step, resuming mine growth that same step), so
  // the shield starts on the same step growth resumes; and this is
  // before the wave-advance block below, so a fresh spawnHunters pending
  // plus a newly set hold is not armed prematurely.
  if (state.ship.spawnShieldPending && state.spawnHoldTimer <= 0) {
    state.ship.spawnShieldPending = false;
    state.ship.spawnShieldTimer = config.spawnShieldDuration;
  }
  checkHunterMineCollisions(state, config);
  checkEnemyBoltMineCollisions(state, config);
  checkLaserMineCollisions(state, config);
  checkLaserHunterCollisions(state, config);
  checkLaserBossCollisions(state, config);
  checkLaserLaunchedMineCollisions(state, config);
  const god = debug?.god ?? false;
  const shieldActive = state.ship.spawnShieldTimer > 0;
  checkLaunchedMineShipCollisions(state, config, god, shieldActive);
  checkLaserBoltCollisions(state, config);
  checkLaserPodCollisions(state, config);
  checkShipMineCollisions(state, config, god, shieldActive);
  checkShipHunterCollisions(state, config, god, shieldActive);
  checkEnemyBoltShipCollisions(state, config, god, shieldActive);
  if (state.ship.shieldFlashTimer > 0) state.ship.shieldFlashTimer = Math.max(0, state.ship.shieldFlashTimer - dt);
  if (state.ship.spawnShieldTimer > 0 && state.spawnHoldTimer <= 0) state.ship.spawnShieldTimer = Math.max(0, state.ship.spawnShieldTimer - dt);
  updatePickups(state, dt, config);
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
  let anyHunterActive = false;
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (enemy && enemy.active) {
      anyHunterActive = true;
      break;
    }
  }
  if (!state.gameOver && state.mines.length > 0 && !anyMineActive && !anyHunterActive && !state.boss.active) {
    state.wave += 1;
    seedWaveRng(state, config);
    spawnWave(state, config);
    spawnHunters(state, config);
    spawnBoss(state, config);
    state.flags.waveCleared = true;
    // Hold growth for the fanfare only on a real clear (new wave >= 2);
    // the initial wave 0 -> 1 spawn grows immediately.
    if (state.wave >= 2) state.spawnHoldTimer = config.fanfareDuration;
  }

  ageFlashes(state, dt, config);

  computeProximity(state.ship.position, config.arena.shipRadius, config.arena, state.faces);
  state.time += dt;
  // The virtual cursor (aimX/aimY) persists across steps: it is a
  // position, not a per-frame delta, so it is not cleared here.
}

// Debug-only (main.ts KeyN): spawn the next wave immediately, replacing
// the current mines, with the usual fanfare growth hold. No-op on game
// over, where a reset is required instead.
export function debugAdvanceWave(state: SimState, config: SimConfig): void {
  if (state.gameOver) return;
  state.wave += 1;
  seedWaveRng(state, config);
  spawnWave(state, config);
  spawnHunters(state, config);
  spawnBoss(state, config);
  state.spawnHoldTimer = config.fanfareDuration;
  state.flags.waveCleared = true;
}

// Re-exported for convenience in tests / main wiring.
export { createInputState };
