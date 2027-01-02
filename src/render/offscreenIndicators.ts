import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import { MINE_BOB_AMPLITUDE } from '../sim/mines';
import { projectOffscreen, projectToNdc, segmentHitsCore } from './offscreen';
import type { OffscreenNdc, OffscreenProjection } from './offscreen';

export interface OffscreenIndicators {
  sync: (camera: THREE.PerspectiveCamera, state: SimState, input: InputState) => void;
}

const MINE_COLOR = 0xff2244;
const GOLD_CARRIER_COLOR = 0xffcc00;
const SKIRMISHER_COLOR = 0xff8800;
const LANCER_COLOR = 0xff00ff;
const BOSS_COLOR = 0xff8800;
const REPAIR_COLOR = 0x00ff66;
const OVERCHARGE_COLOR = 0x00ffff;

interface MarkerSlot {
  element: HTMLElement;
  color: number;
  isBoss: boolean;
  isOccluded: boolean;
  hidden: boolean;
}

function hexCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

// One pooled DOM arrow per off-screen target, clamped to a ring inside
// the screen edge and rotated toward the target. Mines (incl. gold
// carriers and boss-launched supply mines, which live in state.mines),
// hunters, the boss, and pickup pods are shown; enemy bolts and the
// boss's orbiting/launched mines are not. Only during active play
// (input.locked && !state.dying && !state.gameOver, the reticle
// predicate). All markers are preallocated at creation; sync() only
// repositions, recolours, and hides/shows them.
export function createOffscreenIndicators(config: SimConfig): OffscreenIndicators {
  const coreHalf = config.arena.coreHalf;
  const container = document.getElementById('hud') ?? document.body;
  const poolSize = config.minePoolSize + config.enemyPoolSize + 1 + config.pickupPoolSize;
  const slots: MarkerSlot[] = [];
  for (let i = 0; i < poolSize; i++) {
    const element = document.createElement('div');
    element.className = 'offscreen-marker hidden';
    container.appendChild(element);
    slots.push({ element, color: -1, isBoss: false, isOccluded: false, hidden: true });
  }

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const target = new THREE.Vector3();
  const projection: OffscreenProjection = { visible: false, ndcX: 0, ndcY: 0 };
  const ndc: OffscreenNdc = { ndcX: 0, ndcY: 0 };

  function hideSlot(slot: MarkerSlot): void {
    if (!slot.hidden) {
      slot.hidden = true;
      slot.element.classList.add('hidden');
    }
  }

  function hideAll(): void {
    for (const slot of slots) hideSlot(slot);
  }

  // Show the next free slot for `target` if it projects off-screen or
  // is on-screen but occluded by the core cube. Returns true when a
  // slot was consumed.
  function show(
    cursor: number,
    tanHalfFovY: number,
    aspect: number,
    width: number,
    height: number,
    camera: THREE.PerspectiveCamera,
    color: number,
    isBoss: boolean,
  ): boolean {
    if (cursor >= slots.length) return false;
    const slot = slots[cursor];
    if (!slot) return false;
    projectOffscreen(target, camera.position, right, up, forward, tanHalfFovY, aspect, projection);
    let transform: string;
    let occluded = false;
    if (projection.visible) {
      const x = width / 2 + projection.ndcX * (width / 2);
      const y = height / 2 - projection.ndcY * (height / 2);
      // The glyph points up at rotate(0); atan2(dx, -dy) turns it
      // toward the clamped position on every edge.
      const degrees = (Math.atan2(x - width / 2, -(y - height / 2)) * 180) / Math.PI;
      // GPU-composited only: translate3d (no left/top layout thrashing)
      // then re-centre on the marker's own box, then rotate.
      transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) rotate(${degrees}deg)`;
    } else {
      // On-screen: only mark it when the camera->target segment hits
      // the core, so the diamond floats at the target's true
      // projection over the core face.
      if (!projectToNdc(target, camera.position, right, up, forward, tanHalfFovY, aspect, ndc)) return false;
      if (Math.abs(ndc.ndcX) > 1 || Math.abs(ndc.ndcY) > 1) return false;
      if (
        Math.abs(camera.position.x) <= coreHalf.x &&
        Math.abs(camera.position.y) <= coreHalf.y &&
        Math.abs(camera.position.z) <= coreHalf.z
      ) return false;
      if (!segmentHitsCore(camera.position, target, coreHalf)) return false;
      const px = width / 2 + ndc.ndcX * (width / 2);
      const py = height / 2 - ndc.ndcY * (height / 2);
      // Screen-aligned diamond: no rotate().
      transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%)`;
      occluded = true;
    }
    slot.element.style.transform = transform;
    if (slot.isOccluded !== occluded) {
      slot.isOccluded = occluded;
      slot.element.classList.toggle('occluded', occluded);
    }
    if (slot.color !== color) {
      slot.color = color;
      const css = hexCss(color);
      slot.element.style.color = css;
      slot.element.style.filter = `drop-shadow(0 0 6px ${css})`;
    }
    if (slot.isBoss !== isBoss) {
      slot.isBoss = isBoss;
      slot.element.classList.toggle('boss', isBoss);
    }
    if (slot.hidden) {
      slot.hidden = false;
      slot.element.classList.remove('hidden');
    }
    return true;
  }

  return {
    sync(camera: THREE.PerspectiveCamera, state: SimState, input: InputState): void {
      if (!(input.locked && !state.dying && !state.gameOver)) {
        hideAll();
        return;
      }
      // chaseCamera.update() moves the camera without refreshing the
      // scene graph, so refresh matrixWorld before reading its basis
      // (same requirement as updateAim in main.ts).
      camera.updateMatrixWorld();
      const elements = camera.matrixWorld.elements;
      // Column-major matrixWorld: column 0 is right, column 1 is up,
      // and column 2 is the camera's backward axis. Three.js cameras
      // look down local -Z, so forward is the negated column 2
      // (equivalent to camera.getWorldDirection(forward)).
      right.set(elements[0], elements[1], elements[2]);
      up.set(elements[4], elements[5], elements[6]);
      forward.set(-elements[8], -elements[9], -elements[10]);

      const tanHalfFovY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const aspect = camera.aspect;
      const width = window.innerWidth;
      const height = window.innerHeight;

      let cursor = 0;
      for (const mine of state.mines) {
        if (!mine.active) continue;
        // Bobbed centre, matching the rendered mesh (mines.ts).
        const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
        target.set(
          mine.position.x + mine.bobAxis.x * bob,
          mine.position.y + mine.bobAxis.y * bob,
          mine.position.z + mine.bobAxis.z * bob,
        );
        if (show(cursor, tanHalfFovY, aspect, width, height, camera, mine.isGoldCarrier ? GOLD_CARRIER_COLOR : MINE_COLOR, false)) {
          cursor++;
        }
      }
      for (const enemy of state.enemies) {
        if (!enemy.active) continue;
        target.set(enemy.position.x, enemy.position.y, enemy.position.z);
        if (show(cursor, tanHalfFovY, aspect, width, height, camera, enemy.kind === 'lancer' ? LANCER_COLOR : SKIRMISHER_COLOR, false)) {
          cursor++;
        }
      }
      if (state.boss.active) {
        target.set(state.boss.position.x, state.boss.position.y, state.boss.position.z);
        if (show(cursor, tanHalfFovY, aspect, width, height, camera, BOSS_COLOR, true)) {
          cursor++;
        }
      }
      for (const pod of state.pickups) {
        if (!pod.active) continue;
        target.set(pod.position.x, pod.position.y, pod.position.z);
        if (show(cursor, tanHalfFovY, aspect, width, height, camera, pod.reward === 'repair' ? REPAIR_COLOR : OVERCHARGE_COLOR, false)) {
          cursor++;
        }
      }
      for (let i = cursor; i < slots.length; i++) {
        const slot = slots[i];
        if (slot) hideSlot(slot);
      }
    },
  };
}
