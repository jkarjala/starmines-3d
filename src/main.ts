import * as THREE from 'three';
import './style.css';
import { createSoundEngine } from './audio/sound';
import { PointerLockInput } from './input/pointerLockInput';
import { TouchInput } from './input/touchInput';
import { createArenaRenderer } from './render/arena';
import { createBossRenderer } from './render/boss';
import { createChaseCamera } from './render/camera';
import { createCoreHud } from './render/coreHud';
import { createEnemyRenderer } from './render/enemies';
import type { EnemyBoltPrevPose, EnemyPrevPose } from './render/enemies';
import { createHud, reticleToNdc } from './render/hud';
import { createLaserRenderer } from './render/lasers';
import { createMineRenderer } from './render/mines';
import { createPickupRenderer } from './render/pickups';
import { createScene } from './render/scene';
import { createShipRenderer } from './render/ship';
import { createSightline } from './render/sightline';
import { createParticleRenderer } from './render/particles';
import { raycastAim } from './render/aim';
import type { AimResult } from './render/aim';
import { DEFAULT_CONFIG } from './sim/config';
import { parseDebugHash } from './sim/debug';
import { createSimState, debugAdvanceWave, resetSim, stepSim } from './sim/game';
import { AIM_CONE_MAX_ANGLE, MAX_LASER_RANGE } from './sim/input';
import { clearTransientInput, createInputState } from './sim/input';
import type { Vec3 } from './sim/vec3';

const config = DEFAULT_CONFIG;
const debug = parseDebugHash(window.location.hash);
if (debug.enabled) console.info('[debug]', debug);
const state = createSimState(config);
resetSim(state, config, debug.startWave); // spawn the start wave before the first frame
const input = createInputState();

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app container');

const { renderer, scene, camera, resize } = createScene(container);
const arenaRenderer = createArenaRenderer(scene, config);
const coreHud = createCoreHud(scene);
const shipRenderer = createShipRenderer(scene);
const laserRenderer = createLaserRenderer(scene, config.laserPoolSize);
const mineRenderer = createMineRenderer(scene, config);
const bossRenderer = createBossRenderer(scene, config);
const enemyRenderer = createEnemyRenderer(scene, config);
const pickupRenderer = createPickupRenderer(scene, config);
const chaseCamera = createChaseCamera(camera, config.arena);
const hud = createHud(config);
const sightline = createSightline(scene, config);
const particleRenderer = createParticleRenderer(scene, camera);

const pointerLockInput = new PointerLockInput();
pointerLockInput.attach(renderer.domElement, input, config.cursorSensitivity);

const sound = createSoundEngine(config);

const touchInput = new TouchInput();
touchInput.attach(renderer.domElement, input, {
  onActivate: () => {
    sound.ensure();
    const hint = document.getElementById('controls-hint');
    if (hint) hint.textContent = 'Left drag: thrust/strafe · release: brake · Right drag: aim · Tap: fire';
  },
  isGameOver: () => state.gameOver,
});

// Touch tap on game over restarts (TouchInput leaves game-over touches
// untracked, so this listener owns the reset).
window.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch' || !state.gameOver) return;
  resetSim(state, config, debug.startWave);
  input.aimX = 0;
  input.aimY = 0;
  input.firing = false;
  input.locked = true;
});

renderer.domElement.addEventListener('click', () => {
  // AudioContext creation/resume needs a user gesture.
  sound.ensure();
  if (state.gameOver) {
    resetSim(state, config, debug.startWave);
    input.aimX = 0;
    input.aimY = 0;
    input.firing = false;
  }
  if (!input.locked) {
    renderer.domElement.requestPointerLock();
  }
});

window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyM' && !event.repeat) sound.toggleMute();
});

// Debug only: N spawns the next wave immediately, any time (paused or
// not). Ignored outside debug mode.
window.addEventListener('keydown', (event) => {
  if (debug.enabled && event.code === 'KeyN' && !event.repeat) {
    debugAdvanceWave(state, config);
  }
});

// Enter restarts after game over (R is strafe-up, never restart).
window.addEventListener('keydown', (event) => {
  if (event.code === 'Enter' && state.gameOver) {
    resetSim(state, config, debug.startWave);
    input.aimX = 0;
    input.aimY = 0;
    input.firing = false;
    renderer.domElement.requestPointerLock();
  }
});

window.addEventListener('resize', () => {
  resize(window.innerWidth, window.innerHeight);
});

// Fullscreen toggle: document (not #app/canvas) so the HUD stays visible.
// State is synced only from fullscreenchange; the click never requests
// pointer lock or resets the sim.
const fullscreenButton = document.getElementById('fullscreen-button');
if (fullscreenButton && typeof document.documentElement.requestFullscreen !== 'function') {
  fullscreenButton.classList.add('hidden');
} else if (fullscreenButton) {
  fullscreenButton.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { /* fullscreenchange resyncs */ });
    } else {
      document.documentElement.requestFullscreen().catch(() => { /* fullscreenchange resyncs */ });
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const isFullscreen = document.fullscreenElement !== null;
    fullscreenButton.classList.toggle('is-fullscreen', isFullscreen);
    fullscreenButton.setAttribute('aria-pressed', String(isFullscreen));
    fullscreenButton.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
    fullscreenButton.title = isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
  });
  // Unreachable while pointer-locked (cursor hidden): hide it, including
  // the exit/minimize state, and restore it on unlock. Touch sets
  // input.locked without a pointer-lock element, so it stays tappable.
  document.addEventListener('pointerlockchange', () => {
    fullscreenButton.classList.toggle('hidden', document.pointerLockElement !== null);
  });
}

let lastTime = performance.now();
let accumulator = 0;
let wasDying = false;

// Auto-pause when the tab/window leaves the foreground. Desktop already
// pauses via pointer-lock exit, but touch never unlocks, so without
// this the sim kept its `locked` state and resumed with stuck inputs
// (a finger released while hidden never delivered pointerup). Unlocking
// stops stepping in frame() and shows the pause overlay; resume still
// requires a click (pointer lock) or touch, as before.
function pauseGame(): void {
  if (document.pointerLockElement) document.exitPointerLock();
  input.locked = false;
  clearTransientInput(input);
  touchInput.releaseAll();
  accumulator = 0;
  lastTime = performance.now();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pauseGame();
  } else {
    // No catch-up burst for the hidden interval; resume needs input.
    lastTime = performance.now();
    accumulator = 0;
  }
});
window.addEventListener('blur', pauseGame);
window.addEventListener('pagehide', pauseGame);
window.addEventListener('focus', () => {
  lastTime = performance.now();
  accumulator = 0;
});

// Render interpolation: the sim advances at a fixed 60 Hz, but the display
// may refresh faster (e.g. 240 Hz), so sim-driven visuals would otherwise
// jump every 4th frame while the camera glides. Snapshot the ship pose
// and laser positions before each step and lerp/slerp toward the latest
// tick by the accumulator remainder. The sightline uses the interpolated
// ship pose too, so it stays attached to the rendered nose.
const prevPos = new THREE.Vector3(state.ship.position.x, state.ship.position.y, state.ship.position.z);
const prevQuat = new THREE.Quaternion(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
const prevLaserPositions: THREE.Vector3[] = [];
const prevLaserActive: boolean[] = [];
for (let i = 0; i < config.laserPoolSize; i++) {
  prevLaserPositions.push(new THREE.Vector3());
  prevLaserActive.push(false);
}
function snapshotLasers(): void {
  for (let i = 0; i < state.lasers.length; i++) {
    const laser = state.lasers[i];
    const prev = prevLaserPositions[i];
    if (!laser || !prev) continue;
    prev.set(laser.position.x, laser.position.y, laser.position.z);
    prevLaserActive[i] = laser.active;
  }
}
const prevEnemyPositions: THREE.Vector3[] = [];
const prevEnemyActive: boolean[] = [];
const prevEnemyQuats: THREE.Quaternion[] = [];
for (let i = 0; i < config.enemyPoolSize; i++) {
  prevEnemyPositions.push(new THREE.Vector3());
  prevEnemyActive.push(false);
  prevEnemyQuats.push(new THREE.Quaternion());
}
const prevEnemyBoltPositions: THREE.Vector3[] = [];
const prevEnemyBoltActive: boolean[] = [];
for (let i = 0; i < config.enemyBoltPoolSize; i++) {
  prevEnemyBoltPositions.push(new THREE.Vector3());
  prevEnemyBoltActive.push(false);
}
const prevEnemies: EnemyPrevPose = { positions: prevEnemyPositions, active: prevEnemyActive, quats: prevEnemyQuats };
const prevEnemyBolts: EnemyBoltPrevPose = { positions: prevEnemyBoltPositions, active: prevEnemyBoltActive };
function snapshotEnemies(): void {
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    const prev = prevEnemyPositions[i];
    const prevQuat = prevEnemyQuats[i];
    if (!enemy || !prev || !prevQuat) continue;
    prev.set(enemy.position.x, enemy.position.y, enemy.position.z);
    prevQuat.set(enemy.orientation.x, enemy.orientation.y, enemy.orientation.z, enemy.orientation.w);
    prevEnemyActive[i] = enemy.active;
  }
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    const prev = prevEnemyBoltPositions[i];
    if (!bolt || !prev) continue;
    prev.set(bolt.position.x, bolt.position.y, bolt.position.z);
    prevEnemyBoltActive[i] = bolt.active;
  }
}
const targetPos = new THREE.Vector3();
const targetQuat = new THREE.Quaternion();
const renderPos = new THREE.Vector3().copy(prevPos);
const renderQuat = new THREE.Quaternion().copy(prevQuat);
// Latest sim velocity (not interpolated): the camera's velocity lead must
// flip on the same tick a wall bounce reverses the ship, or the camera
// keeps travelling in the old direction and drops below the ship.
const shipVelocity = new THREE.Vector3();

// Virtual gimbal convergence: unproject the virtual cursor (aimX, aimY)
// from the active chase camera into a 3D ray, intersect it against
// active mines and the arena walls (clamped to MAX_LASER_RANGE), and
// derive input.aimDir from the ship nose toward that hit point,
// clamped to a 35° cone of ship forward. Called before stepSim (with
// the pre-step sim pose, so lasers fired this tick use it) and again
// after the camera update (with the interpolated render pose, so the
// HUD reticle and aiming beam show the freshest target). Preallocated
// scratch only.
const aimNdc = new THREE.Vector3();
const aimRayDir = new THREE.Vector3();
const aimForward = new THREE.Vector3();
const aimDesired = new THREE.Vector3();
const aimAxis = new THREE.Vector3();
const aimUp = new THREE.Vector3();
const aimShipPos = new THREE.Vector3();
const aimShipQuat = new THREE.Quaternion();
const aimOrigin: Vec3 = { x: 0, y: 0, z: 0 };
const aimDirPlain: Vec3 = { x: 0, y: 0, z: 0 };
const aimHit: Vec3 = { x: 0, y: 0, z: 0 };
const aimResult: AimResult = { mineIndex: -1, enemyIndex: -1, bossHit: false };
const aimNdcPoint = { x: 0, y: 0 };

function updateAim(position: THREE.Vector3, orientation: THREE.Quaternion): void {
  if (!input.locked) return;
  aimForward.set(0, 0, -1).applyQuaternion(orientation);
  const noseX = position.x + aimForward.x * 2.0;
  const noseY = position.y + aimForward.y * 2.0;
  const noseZ = position.z + aimForward.z * 2.0;

  // Camera not yet placed (first frame): fall back to straight ahead.
  if (camera.position.lengthSq() < 1e-9) {
    input.aimTargetPoint.x = noseX + aimForward.x * MAX_LASER_RANGE;
    input.aimTargetPoint.y = noseY + aimForward.y * MAX_LASER_RANGE;
    input.aimTargetPoint.z = noseZ + aimForward.z * MAX_LASER_RANGE;
    input.aimHitMine = false;
    input.aimHitMineIndex = -1;
    input.aimHitEnemy = false;
    input.aimHitEnemyIndex = -1;
    input.aimHitBoss = false;
    input.aimDir.x = aimForward.x;
    input.aimDir.y = aimForward.y;
    input.aimDir.z = aimForward.z;
    return;
  }

  // Refresh matrixWorldInverse: chaseCamera.update() moves the
  // camera but does not update the scene graph, so unproject()
  // would otherwise use last frame's orientation while the ray
  // origin below uses the new position — a one-frame lag that
  // misaligns the sightline/laser from the reticle when turning.
  // Map the cursor through the same 35% reticle travel the HUD
  // uses, so the ray passes through the reticle pixel.
  camera.updateMatrixWorld();
  reticleToNdc(input.aimX, input.aimY, window.innerWidth, window.innerHeight, aimNdcPoint);
  aimNdc.set(aimNdcPoint.x, aimNdcPoint.y, 0.5).unproject(camera);
  aimRayDir.subVectors(aimNdc, camera.position);
  if (aimRayDir.lengthSq() < 1e-12) {
    aimRayDir.copy(aimForward);
  } else {
    aimRayDir.normalize();
  }
  aimOrigin.x = camera.position.x;
  aimOrigin.y = camera.position.y;
  aimOrigin.z = camera.position.z;
  aimDirPlain.x = aimRayDir.x;
  aimDirPlain.y = aimRayDir.y;
  aimDirPlain.z = aimRayDir.z;

  if (raycastAim(aimOrigin, aimDirPlain, state.mines, state.enemies, config, aimHit, aimResult, state.boss)) {
    const dx = aimHit.x - aimOrigin.x;
    const dy = aimHit.y - aimOrigin.y;
    const dz = aimHit.z - aimOrigin.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > MAX_LASER_RANGE) {
      const s = MAX_LASER_RANGE / dist;
      aimHit.x = aimOrigin.x + dx * s;
      aimHit.y = aimOrigin.y + dy * s;
      aimHit.z = aimOrigin.z + dz * s;
    }
    input.aimHitMine = aimResult.mineIndex >= 0;
    input.aimHitMineIndex = aimResult.mineIndex;
    input.aimHitEnemy = aimResult.enemyIndex >= 0;
    input.aimHitEnemyIndex = aimResult.enemyIndex;
    input.aimHitBoss = aimResult.bossHit;
  } else {
    aimHit.x = aimOrigin.x + aimDirPlain.x * MAX_LASER_RANGE;
    aimHit.y = aimOrigin.y + aimDirPlain.y * MAX_LASER_RANGE;
    aimHit.z = aimOrigin.z + aimDirPlain.z * MAX_LASER_RANGE;
    input.aimHitMine = false;
    input.aimHitMineIndex = -1;
    input.aimHitEnemy = false;
    input.aimHitEnemyIndex = -1;
    input.aimHitBoss = false;
  }
  input.aimTargetPoint.x = aimHit.x;
  input.aimTargetPoint.y = aimHit.y;
  input.aimTargetPoint.z = aimHit.z;

  // Nose -> target, clamped to the forward cone.
  aimDesired.set(aimHit.x - noseX, aimHit.y - noseY, aimHit.z - noseZ);
  if (aimDesired.lengthSq() < 1e-12) {
    aimDesired.copy(aimForward);
  } else {
    aimDesired.normalize();
    const angle = aimForward.angleTo(aimDesired);
    if (angle > AIM_CONE_MAX_ANGLE) {
      aimAxis.crossVectors(aimForward, aimDesired);
      if (aimAxis.lengthSq() < 1e-12) {
        aimUp.set(0, 1, 0).applyQuaternion(orientation);
        aimAxis.crossVectors(aimForward, aimUp);
        if (aimAxis.lengthSq() < 1e-12) aimAxis.set(1, 0, 0);
      }
      aimAxis.normalize();
      // Rotating desired by -(excess) about forward x desired moves it
      // toward forward (see sign check: +rotation moves it away).
      aimDesired.applyAxisAngle(aimAxis, -(angle - AIM_CONE_MAX_ANGLE));
    }
  }
  input.aimDir.x = aimDesired.x;
  input.aimDir.y = aimDesired.y;
  input.aimDir.z = aimDesired.z;
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  let frameDt = (now - lastTime) / 1000;
  lastTime = now;
  if (frameDt > 0.05) frameDt = 0.05;
  if (frameDt < 0) frameDt = 0;

  if (input.locked) {
    sound.ensure();
    accumulator += frameDt;
    while (accumulator >= config.dt) {
      prevPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
      prevQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
      snapshotLasers();
      snapshotEnemies();
      // Refresh aim from the current (pre-step) pose on every step so
      // multi-step frames never fire using a stale aim vector.
      aimShipPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
      aimShipQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
      updateAim(aimShipPos, aimShipQuat);
      stepSim(state, input, config.dt, config, debug);
      // Respawn: dying -> false means the ship just respawned; drop
      // any pre-death turn/fire inputs.
      if (wasDying && !state.dying) {
        input.aimX = 0;
        input.aimY = 0;
        input.firing = false;
      }
      wasDying = state.dying;
      // Per-step one-shots (laser, wall bounce, explosions) so
      // multiple ticks in one frame do not lose events.
      sound.step(state, input);
      accumulator -= config.dt;
    }
    targetPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
    targetQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
    const alpha = accumulator / config.dt;
    renderPos.lerpVectors(prevPos, targetPos, alpha);
    renderQuat.slerpQuaternions(prevQuat, targetQuat, alpha);
    laserRenderer.sync(state, prevLaserPositions, prevLaserActive, alpha);
    enemyRenderer.sync(state, prevEnemies, prevEnemyBolts, alpha);
  } else {
    accumulator = 0;
    prevPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
    prevQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
    renderPos.copy(prevPos);
    renderQuat.copy(prevQuat);
    snapshotLasers();
    snapshotEnemies();
    laserRenderer.sync(state, prevLaserPositions, prevLaserActive, 0);
    enemyRenderer.sync(state, prevEnemies, prevEnemyBolts, 0);
  }

  sound.sync(state, input);
  arenaRenderer.sync(state);
  shipRenderer.sync(renderPos, renderQuat, input, !state.dying);
  mineRenderer.sync(state);
  bossRenderer.sync(state);
  pickupRenderer.sync(state, renderPos, input);
  shipVelocity.set(state.ship.velocity.x, state.ship.velocity.y, state.ship.velocity.z);
  chaseCamera.update(renderPos, renderQuat, shipVelocity, frameDt);
  if (input.locked) updateAim(renderPos, renderQuat);
  hud.sync(state, input);
  coreHud.sync(state);
  sightline.sync(renderPos, renderQuat, state, input);
  particleRenderer.sync(state, frameDt);
  renderer.render(scene, camera);
}

requestAnimationFrame(frame);
