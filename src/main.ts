import * as THREE from 'three';
import './style.css';
import { PointerLockInput } from './input/pointerLockInput';
import { createArenaRenderer } from './render/arena';
import { createChaseCamera } from './render/camera';
import { createHud } from './render/hud';
import { createLaserRenderer } from './render/lasers';
import { createMineRenderer } from './render/mines';
import { createScene } from './render/scene';
import { createShipRenderer } from './render/ship';
import { createSightline } from './render/sightline';
import { createParticleRenderer } from './render/particles';
import { DEFAULT_CONFIG } from './sim/config';
import { createSimState, resetSim, stepSim } from './sim/game';
import { createInputState } from './sim/input';

const config = DEFAULT_CONFIG;
const state = createSimState(config);
resetSim(state, config); // spawn wave 1 before the first frame
const input = createInputState();

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app container');

const { renderer, scene, camera, resize } = createScene(container);
const arenaRenderer = createArenaRenderer(scene);
const shipRenderer = createShipRenderer(scene);
const laserRenderer = createLaserRenderer(scene, config.laserPoolSize);
const mineRenderer = createMineRenderer(scene, config.minePoolSize, config.mineRadius);
const chaseCamera = createChaseCamera(camera);
const hud = createHud(config);
const sightline = createSightline(scene, config);
const particleRenderer = createParticleRenderer(scene);

const pointerLockInput = new PointerLockInput();
pointerLockInput.attach(renderer.domElement, input);

renderer.domElement.addEventListener('click', () => {
  if (!input.locked) {
    renderer.domElement.requestPointerLock();
  }
});

// Enter restarts after game over (R is strafe-up, never restart).
// Pointer lock is re-acquired by clicking the canvas, as before.
window.addEventListener('keydown', (event) => {
  if (event.code === 'Enter' && state.gameOver) {
    resetSim(state, config);
    input.mouseDX = 0;
    input.mouseDY = 0;
    input.firing = false;
  }
});

window.addEventListener('resize', () => {
  resize(window.innerWidth, window.innerHeight);
});

let lastTime = performance.now();
let accumulator = 0;

// Render interpolation: the sim advances at a fixed 60 Hz, but the display
// may refresh faster (e.g. 240 Hz), so the ship pose would otherwise jump
// every 4th frame while the camera glides. Snapshot the pose before each
// step and lerp/slerp toward the latest tick by the accumulator remainder.
const prevPos = new THREE.Vector3(state.ship.position.x, state.ship.position.y, state.ship.position.z);
const prevQuat = new THREE.Quaternion(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
const targetPos = new THREE.Vector3();
const targetQuat = new THREE.Quaternion();
const renderPos = new THREE.Vector3().copy(prevPos);
const renderQuat = new THREE.Quaternion().copy(prevQuat);

function frame(now: number): void {
  requestAnimationFrame(frame);
  let frameDt = (now - lastTime) / 1000;
  lastTime = now;
  if (frameDt > 0.05) frameDt = 0.05;
  if (frameDt < 0) frameDt = 0;

  if (input.locked) {
    accumulator += frameDt;
    while (accumulator >= config.dt) {
      prevPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
      prevQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
      stepSim(state, input, config.dt, config);
      accumulator -= config.dt;
    }
    targetPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
    targetQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
    const alpha = accumulator / config.dt;
    renderPos.lerpVectors(prevPos, targetPos, alpha);
    renderQuat.slerpQuaternions(prevQuat, targetQuat, alpha);
  } else {
    accumulator = 0;
    prevPos.set(state.ship.position.x, state.ship.position.y, state.ship.position.z);
    prevQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
    renderPos.copy(prevPos);
    renderQuat.copy(prevQuat);
  }

  arenaRenderer.sync(state);
  shipRenderer.sync(renderPos, renderQuat, input, !state.dying);
  laserRenderer.sync(state);
  mineRenderer.sync(state);
  chaseCamera.update(renderPos, renderQuat, frameDt);
  hud.sync(state, input, camera);
  sightline.sync(state, input);
  particleRenderer.sync(state, frameDt);
  renderer.render(scene, camera);
}

requestAnimationFrame(frame);
