import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import type { Vec3 } from '../sim/vec3';
import { raycastAim } from './aim';

export interface Sightline {
  sync: (position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState, input: InputState) => void;
}

function pipKindColor(kind: InputState['pipKind']): number {
  switch (kind) {
    case 'mine':
      return 0xff2244;
    case 'skirmisher':
      return 0xff00aa;
    case 'lancer':
      return 0xff6600;
    case 'boss':
    case 'launched':
      return 0xff8800;
    case 'bolt':
      return 0xff44ff;
  }
}

// 3D aiming laser: a line from the ship nose (interpolated render
// pose, the same pose as the ship mesh and camera) directly to
// input.aimTargetPoint — the point the chase-camera ray hit, computed
// in main.ts. The HUD reticle, this beam, and fired laser bolts
// (input.aimDir) therefore converge on the exact same 3D spot. On a
// PIP 2 lock (input.pipLocked && input.pipActive), the line brightens
// in the pipKind colour and a small fixed-size sphere highlights the
// predicted centre (input.pipPosition, matching render/pip.ts);
// otherwise the line is plain cyan and there is no highlight — a hit
// on a target's current position no longer highlights. Hidden by
// default: shown only while input.showSightline is set (debug toggle,
// key L), and only when pointer-locked. Falls back to a forward
// raycast if aimTargetPoint was never computed (e.g. first frame
// before main.ts runs updateAim).
export function createSightline(scene: THREE.Scene, config: SimConfig): Sightline {
  const lineGeometry = new THREE.BufferGeometry();
  const linePositions = new Float32Array(6);
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  const lineMaterial = new THREE.LineBasicMaterial({
    color: 0x00ffff,
    transparent: true,
    opacity: 0.3,
    depthTest: false,
  });
  const line = new THREE.Line(lineGeometry, lineMaterial);
  line.frustumCulled = false;
  line.renderOrder = 10;
  line.visible = false; // hidden by default; L toggles input.showSightline
  scene.add(line);

  // Small fixed-size aim dot (0.35 u), matching render/pip.ts: scaled
  // to pipRadius it duplicated the target's silhouette.
  const highlightGeometry = new THREE.SphereGeometry(0.35, 16, 12);
  const highlightMaterial = new THREE.MeshBasicMaterial({
    color: 0xff2244,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
  });
  const highlight = new THREE.Mesh(highlightGeometry, highlightMaterial);
  highlight.frustumCulled = false;
  highlight.renderOrder = 10;
  highlight.visible = false;
  scene.add(highlight);

  // Preallocated scratch (no hot-loop allocations).
  const forward = new THREE.Vector3();
  const origin: Vec3 = { x: 0, y: 0, z: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const hit: Vec3 = { x: 0, y: 0, z: 0 };

  return {
    sync(position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState, input: InputState): void {
      if (!input.showSightline || !input.locked || state.dying) {
        line.visible = false;
        highlight.visible = false;
        return;
      }
      forward.set(0, 0, -1).applyQuaternion(orientation);
      origin.x = position.x + forward.x * 2.0;
      origin.y = position.y + forward.y * 2.0;
      origin.z = position.z + forward.z * 2.0;

      if (input.aimTargetPoint.x === 0 && input.aimTargetPoint.y === 0 && input.aimTargetPoint.z === 0) {
        // No convergence point yet: raycast along forward from the nose.
        dir.x = forward.x;
        dir.y = forward.y;
        dir.z = forward.z;
        if (!raycastAim(origin, dir, state.mines, state.enemies, config, hit, undefined, state.boss)) {
          line.visible = false;
          highlight.visible = false;
          return;
        }
      } else {
        hit.x = input.aimTargetPoint.x;
        hit.y = input.aimTargetPoint.y;
        hit.z = input.aimTargetPoint.z;
      }

      linePositions[0] = origin.x;
      linePositions[1] = origin.y;
      linePositions[2] = origin.z;
      linePositions[3] = hit.x;
      linePositions[4] = hit.y;
      linePositions[5] = hit.z;
      const lineAttr = lineGeometry.attributes.position;
      if (lineAttr) lineAttr.needsUpdate = true;
      line.visible = true;

      if (input.pipLocked && input.pipActive) {
        const color = pipKindColor(input.pipKind);
        lineMaterial.color.setHex(color);
        lineMaterial.opacity = 0.85;
        highlightMaterial.color.setHex(color);
        highlight.position.set(input.pipPosition.x, input.pipPosition.y, input.pipPosition.z);
        highlight.visible = true;
      } else {
        lineMaterial.color.setHex(0x00ffff);
        lineMaterial.opacity = 0.3;
        highlight.visible = false;
      }
    },
  };
}
