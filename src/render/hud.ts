import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import type { Vec3 } from '../sim/vec3';
import { raycastAim } from './aim';

export interface Hud {
  sync: (state: SimState, input: InputState, camera: THREE.PerspectiveCamera) => void;
}

export function createHud(config: SimConfig): Hud {
  const crosshair = document.getElementById('crosshair');
  const pauseOverlay = document.getElementById('pause-overlay');
  const gameOverOverlay = document.getElementById('game-over-overlay');
  const scoreEl = document.getElementById('score');
  const waveEl = document.getElementById('wave');
  const hullEl = document.getElementById('hull');

  // Cache last written values so textContent is only touched on change.
  let lastScore = -1;
  let lastWave = -1;
  let lastHull = -1;
  let maxHullSeen = 0;
  let lastCrosshairX = NaN;
  let lastCrosshairY = NaN;

  // Preallocated scratch for crosshair projection (no hot-loop allocs).
  const shipQuat = new THREE.Quaternion();
  const forward = new THREE.Vector3();
  const hit3 = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const camSpace = new THREE.Vector3();
  const origin: Vec3 = { x: 0, y: 0, z: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const hit: Vec3 = { x: 0, y: 0, z: 0 };

  // Project the first hit of the laser line (nose + forward, matching
  // the sim spawn in sim/lasers.ts) onto the screen. The crosshair
  // therefore sits where a shot will actually land, not at screen
  // center. Uses the latest sim pose (state.ship), not the interpolated
  // render pose: lasers spawn from state.ship, and the interpolated
  // pose lags it by up to one tick, which put the crosshair on a
  // different line than the shots. Returns false when the hit is
  // behind the camera.
  function placeCrosshair(state: SimState, camera: THREE.PerspectiveCamera): boolean {
    if (!crosshair) return false;
    shipQuat.set(state.ship.orientation.x, state.ship.orientation.y, state.ship.orientation.z, state.ship.orientation.w);
    forward.set(0, 0, -1).applyQuaternion(shipQuat);
    origin.x = state.ship.position.x + forward.x * 2.0;
    origin.y = state.ship.position.y + forward.y * 2.0;
    origin.z = state.ship.position.z + forward.z * 2.0;
    dir.x = forward.x;
    dir.y = forward.y;
    dir.z = forward.z;
    if (!raycastAim(origin, dir, state.mines, config.arena, hit)) return false;

    camera.updateMatrixWorld();
    hit3.set(hit.x, hit.y, hit.z);
    camSpace.copy(hit3).applyMatrix4(camera.matrixWorldInverse);
    if (camSpace.z >= -0.1) return false; // behind / at the near plane
    projected.copy(hit3).project(camera);
    if (projected.z > 1 || projected.z < -1) return false;

    const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;
    if (Math.abs(x - lastCrosshairX) > 0.5 || Math.abs(y - lastCrosshairY) > 0.5) {
      crosshair.style.left = `${x}px`;
      crosshair.style.top = `${y}px`;
      lastCrosshairX = x;
      lastCrosshairY = y;
    }
    return true;
  }

  return {
    sync(state: SimState, input: InputState, camera: THREE.PerspectiveCamera): void {
      if (crosshair) {
        const visible = input.locked && !state.dying && placeCrosshair(state, camera);
        crosshair.classList.toggle('hidden', !visible);
      }
      if (pauseOverlay) pauseOverlay.classList.toggle('hidden', input.locked || state.gameOver);
      if (gameOverOverlay) gameOverOverlay.classList.toggle('hidden', !state.gameOver);

      if (scoreEl && state.score !== lastScore) {
        scoreEl.textContent = `SCORE ${state.score}`;
        lastScore = state.score;
      }
      if (waveEl && state.wave !== lastWave) {
        waveEl.textContent = `WAVE ${state.wave}`;
        lastWave = state.wave;
      }
      if (hullEl && state.hull !== lastHull) {
        if (state.hull > maxHullSeen) maxHullSeen = state.hull;
        const filled = '▮'.repeat(Math.max(0, state.hull));
        const empty = '▯'.repeat(Math.max(0, maxHullSeen - state.hull));
        hullEl.textContent = `HULL ${filled}${empty}`;
        lastHull = state.hull;
      }
    },
  };
}
