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
import { computeLogoPaused, computeLogoVisible, createHud, reticleToNdc } from './render/hud';
import { createLogo } from './render/logo';
import { createLaserRenderer } from './render/lasers';
import { createMineRenderer } from './render/mines';
import { createOffscreenIndicators } from './render/offscreenIndicators';
import { createPickupRenderer } from './render/pickups';
import { createScene } from './render/scene';
import { createShipRenderer } from './render/ship';
import { createShieldRenderer } from './render/shield';
import { createSightline } from './render/sightline';
import { createPip } from './render/pip';
import { createParticleRenderer } from './render/particles';
import { rayPredictedSphere, raycastAim } from './render/aim';
import type { AimResult } from './render/aim';
import { DEFAULT_CONFIG } from './sim/config';
import { parseDebugHash } from './sim/debug';
import { createSimState, debugAdvanceWave, resetSim, stepSim } from './sim/game';
import { bossCurrentRadius } from './sim/boss';
import { enemyCurrentRadius, hasLineOfSight } from './sim/enemies';
import { AIM_CONE_MAX_ANGLE, MAX_LASER_RANGE, PIP_CONE_ANGLE } from './sim/input';
import { clearTransientInput, createInputState } from './sim/input';
import type { InputState } from './sim/input';
import { MINE_BOB_AMPLITUDE, MINE_HIT_RADIUS_SCALE, mineCurrentRadius } from './sim/mines';
import { computeLeadTarget } from './sim/vec3';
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
const shield = createShieldRenderer(scene, config);
const laserRenderer = createLaserRenderer(scene, config.laserPoolSize);
const mineRenderer = createMineRenderer(scene, config);
const bossRenderer = createBossRenderer(scene, config);
const enemyRenderer = createEnemyRenderer(scene, config);
const pickupRenderer = createPickupRenderer(scene, config);
const chaseCamera = createChaseCamera(camera, config.arena);
const hud = createHud(config);
const offscreenIndicators = createOffscreenIndicators(config);
const sightline = createSightline(scene, config);
const pip = createPip(scene, config);
const particleRenderer = createParticleRenderer(scene, camera);
const logo = createLogo(scene, camera);

const pointerLockInput = new PointerLockInput();
pointerLockInput.attach(renderer.domElement, input, config.cursorSensitivity);

const sound = createSoundEngine(config);
// Create the context eagerly so browsers whose autoplay policy allows
// a running context at load can play the first landing thump on time;
// where the policy suspends it, ensure() is a no-op and the first
// gesture resumes it (see playLogoThump).
sound.ensure();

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
  snapCamera = true;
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
    snapCamera = true;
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
    snapCamera = true;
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
// Set by resetSim restart handlers: the next frame snaps the chase camera
// to the spawn pose instead of damping through the core/walls from the
// pre-reset location.
let snapCamera = false;
// First-lock tracking for the start logo: no input-lock event is reliable
// across pointer-lock (pointerlockchange) and touch (direct locked=true),
// so poll input.locked each frame instead.
let hasStarted = false;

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
const pipCandidate: Vec3 = { x: 0, y: 0, z: 0 };
const pipTargetPos: Vec3 = { x: 0, y: 0, z: 0 };
const pipToPredicted: Vec3 = { x: 0, y: 0, z: 0 };
const pipNose: Vec3 = { x: 0, y: 0, z: 0 };
const pipBest: { cos: number; dist: number; active: boolean } = { cos: -Infinity, dist: Infinity, active: false };

// Evaluate one PIP 2 candidate whose effective (bobbed, for mines) centre
// is already in pipTargetPos. Predicts with computeLeadTarget from the
// nose, applies the range / arena / line-of-sight / 10° cone rejections,
// and keeps the angularly closest candidate (largest cos; tie-break by
// smaller nose distance). No allocations.
function considerPipCandidate(
  input: InputState,
  velocity: Vec3,
  radius: number,
  kind: InputState['pipKind'],
  index: number,
): void {
  computeLeadTarget(pipCandidate, pipTargetPos, velocity, pipNose, config.laserSpeed);
  const noseDx = pipCandidate.x - pipNose.x;
  const noseDy = pipCandidate.y - pipNose.y;
  const noseDz = pipCandidate.z - pipNose.z;
  const noseDist = Math.sqrt(noseDx * noseDx + noseDy * noseDy + noseDz * noseDz);
  if (noseDist > MAX_LASER_RANGE) return;
  if (
    Math.abs(pipCandidate.x) > config.arena.outerHalf.x ||
    Math.abs(pipCandidate.y) > config.arena.outerHalf.y ||
    Math.abs(pipCandidate.z) > config.arena.outerHalf.z
  ) return;
  if (!hasLineOfSight(pipNose, pipCandidate, config.arena.coreHalf)) return;
  pipToPredicted.x = pipCandidate.x - aimOrigin.x;
  pipToPredicted.y = pipCandidate.y - aimOrigin.y;
  pipToPredicted.z = pipCandidate.z - aimOrigin.z;
  const rayDistSq = pipToPredicted.x * pipToPredicted.x + pipToPredicted.y * pipToPredicted.y + pipToPredicted.z * pipToPredicted.z;
  if (rayDistSq < 1e-12) return;
  const cos = (aimDirPlain.x * pipToPredicted.x + aimDirPlain.y * pipToPredicted.y + aimDirPlain.z * pipToPredicted.z) / Math.sqrt(rayDistSq);
  if (cos < Math.cos(PIP_CONE_ANGLE)) return;
  if (!(cos > pipBest.cos + 1e-9 || (Math.abs(cos - pipBest.cos) <= 1e-9 && noseDist < pipBest.dist))) return;
  pipBest.cos = cos;
  pipBest.dist = noseDist;
  pipBest.active = true;
  input.pipPosition.x = pipCandidate.x;
  input.pipPosition.y = pipCandidate.y;
  input.pipPosition.z = pipCandidate.z;
  input.pipRadius = radius;
  input.pipKind = kind;
  input.pipIndex = index;
  input.pipCurrentPosition.x = pipTargetPos.x;
  input.pipCurrentPosition.y = pipTargetPos.y;
  input.pipCurrentPosition.z = pipTargetPos.z;
  input.pipActive = true;
}

function updateAim(position: THREE.Vector3, orientation: THREE.Quaternion): void {
  if (!input.locked) {
    input.pipActive = false;
    input.pipLocked = false;
    input.pipIndex = -1;
    input.pipRadius = 0;
    return;
  }
  aimForward.set(0, 0, -1).applyQuaternion(orientation);
  const noseX = position.x + aimForward.x * 2.0;
  const noseY = position.y + aimForward.y * 2.0;
  const noseZ = position.z + aimForward.z * 2.0;
  pipNose.x = noseX;
  pipNose.y = noseY;
  pipNose.z = noseZ;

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
    input.pipActive = false;
    input.pipLocked = false;
    input.pipIndex = -1;
    input.pipRadius = 0;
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

  // PIP 2 selection: predicted intercept of the shootable mover angularly
  // closest to the reticle ray, in fixed mines -> enemies -> boss ->
  // launched boss mines -> enemy bolts order.
  input.pipActive = false;
  input.pipLocked = false;
  input.pipIndex = -1;
  input.pipRadius = 0;
  input.pipCurrentPosition.x = 0;
  input.pipCurrentPosition.y = 0;
  input.pipCurrentPosition.z = 0;
  pipBest.cos = -Infinity;
  pipBest.dist = Infinity;
  pipBest.active = false;

  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (!mine || !mine.active) continue;
    const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
    pipTargetPos.x = mine.position.x + mine.bobAxis.x * bob;
    pipTargetPos.y = mine.position.y + mine.bobAxis.y * bob;
    pipTargetPos.z = mine.position.z + mine.bobAxis.z * bob;
    considerPipCandidate(input, mine.velocity, mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE, 'mine', i);
  }
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (!enemy || !enemy.active) continue;
    pipTargetPos.x = enemy.position.x;
    pipTargetPos.y = enemy.position.y;
    pipTargetPos.z = enemy.position.z;
    considerPipCandidate(input, enemy.velocity, enemyCurrentRadius(enemy, config), enemy.kind, i);
  }
  if (state.boss.active) {
    pipTargetPos.x = state.boss.position.x;
    pipTargetPos.y = state.boss.position.y;
    pipTargetPos.z = state.boss.position.z;
    considerPipCandidate(input, state.boss.velocity, bossCurrentRadius(state.boss, config), 'boss', -1);
  }
  for (let i = 0; i < state.boss.mines.length; i++) {
    const bossMine = state.boss.mines[i];
    if (!bossMine || bossMine.state !== 'launched') continue;
    pipTargetPos.x = bossMine.position.x;
    pipTargetPos.y = bossMine.position.y;
    pipTargetPos.z = bossMine.position.z;
    considerPipCandidate(input, bossMine.velocity, config.bossMineRadius * MINE_HIT_RADIUS_SCALE, 'launched', i);
  }
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (!bolt || !bolt.active) continue;
    pipTargetPos.x = bolt.position.x;
    pipTargetPos.y = bolt.position.y;
    pipTargetPos.z = bolt.position.z;
    considerPipCandidate(input, bolt.velocity, config.enemyBoltRadius, 'bolt', i);
  }

  // Lock test: only when the unclamped nose -> predicted-centre direction
  // is within the forward cone and the reticle ray hits the predicted
  // sphere. On lock, aim at the predicted centre itself (not the sphere
  // entry point) so shots hit dead-centre.
  if (input.pipActive) {
    pipToPredicted.x = input.pipPosition.x - pipNose.x;
    pipToPredicted.y = input.pipPosition.y - pipNose.y;
    pipToPredicted.z = input.pipPosition.z - pipNose.z;
    const noseDistSq = pipToPredicted.x * pipToPredicted.x + pipToPredicted.y * pipToPredicted.y + pipToPredicted.z * pipToPredicted.z;
    if (noseDistSq >= 1e-12) {
      const noseDist = Math.sqrt(noseDistSq);
      const cosAngle = Math.max(-1, Math.min(1, (aimForward.x * pipToPredicted.x + aimForward.y * pipToPredicted.y + aimForward.z * pipToPredicted.z) / noseDist));
      if (Math.acos(cosAngle) <= AIM_CONE_MAX_ANGLE) {
        const t = rayPredictedSphere(aimOrigin, aimDirPlain, input.pipPosition.x, input.pipPosition.y, input.pipPosition.z, input.pipRadius, config);
        if (Number.isFinite(t)) {
          input.pipLocked = true;
          aimHit.x = input.pipPosition.x;
          aimHit.y = input.pipPosition.y;
          aimHit.z = input.pipPosition.z;
        }
      }
    }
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

  let respawned = false;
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
        respawned = true;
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
    if (respawned) {
      // A respawn teleports the ship (death point -> spawn). Interpolating
      // prevPos -> targetPos would trace a straight line through the core
      // or walls, rendering the ship inside/behind a core face for a frame.
      // Snap to the spawn pose instead.
      renderPos.copy(targetPos);
      renderQuat.copy(targetQuat);
    } else {
      renderPos.lerpVectors(prevPos, targetPos, alpha);
      renderQuat.slerpQuaternions(prevQuat, targetQuat, alpha);
    }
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
  const logoAnimated = computeLogoVisible(state, input, hasStarted);
  const logoVisible = logoAnimated || computeLogoPaused(state, input, hasStarted);
  const pauseTextTopFraction = logo.sync(logoVisible, frameDt, logoAnimated);
  if (logo.takeLanding()) sound.playLogoThump();
  arenaRenderer.sync(state, logo.settlePulse());
  shipRenderer.sync(renderPos, renderQuat, input, !state.dying);
  shield.sync(renderPos, renderQuat, state);
  mineRenderer.sync(state);
  bossRenderer.sync(state);
  pickupRenderer.sync(state, renderPos, input);
  shipVelocity.set(state.ship.velocity.x, state.ship.velocity.y, state.ship.velocity.z);
  if (respawned || snapCamera) {
    // Damping from the pre-teleport camera position would sweep through
    // the core/walls; teleport the camera to the follow pose instead.
    chaseCamera.snap(renderPos, renderQuat, shipVelocity);
    snapCamera = false;
  } else {
    chaseCamera.update(renderPos, renderQuat, shipVelocity, frameDt);
  }
  if (input.locked) {
    hasStarted = true;
    updateAim(renderPos, renderQuat);
  }
  hud.sync(state, input, hasStarted, pauseTextTopFraction);
  // After the chase camera update above so camera.position/matrixWorld
  // are current for the edge-arrow projection.
  offscreenIndicators.sync(camera, state, input);
  coreHud.sync(state);
  sightline.sync(renderPos, renderQuat, state, input);
  pip.sync(state, input);
  particleRenderer.sync(state, frameDt);
  renderer.render(scene, camera);
}

requestAnimationFrame(frame);
