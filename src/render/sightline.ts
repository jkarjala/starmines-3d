import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import { MINE_BOB_AMPLITUDE, MINE_HIT_RADIUS_SCALE } from '../sim/mines';
import type { Vec3 } from '../sim/vec3';
import { raycastAim } from './aim';
import type { AimResult } from './aim';

export interface Sightline {
  sync: (position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState, input: InputState) => void;
}

// Permanent faint 3D sightline along the laser path: a line from the
// ship nose along forward to the first hit (arena or mine), using the
// interpolated render pose (the same pose the ship mesh and camera
// use) so the line stays attached to the rendered nose between sim
// ticks. Using the latest sim pose instead would hold the line frozen
// for several render frames at high refresh rates while the ship
// glides, then jump it by a full tick of travel — the line detaches
// from the nose and strobes into apparent parallel copies.
// When the line hits a mine, the line brightens in mine red and a
// wireframe sphere at the mine's bobbed center (hit radius) highlights
// the target. Visible whenever pointer-locked, firing or not.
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
  scene.add(line);

  const highlightGeometry = new THREE.SphereGeometry(1, 12, 8);
  const highlightMaterial = new THREE.LineBasicMaterial({
    color: 0xff2244,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });
  const highlight = new THREE.LineSegments(new THREE.EdgesGeometry(highlightGeometry, 30), highlightMaterial);
  highlight.frustumCulled = false;
  highlight.renderOrder = 10;
  highlight.visible = false;
  scene.add(highlight);

  // Preallocated scratch (no hot-loop allocations).
  const forward = new THREE.Vector3();
  const origin: Vec3 = { x: 0, y: 0, z: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const hit: Vec3 = { x: 0, y: 0, z: 0 };
  const result: AimResult = { mineIndex: -1 };

  return {
    sync(position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState, input: InputState): void {
      if (!input.locked || state.dying) {
        line.visible = false;
        highlight.visible = false;
        return;
      }
      forward.set(0, 0, -1).applyQuaternion(orientation);
      origin.x = position.x + forward.x * 2.0;
      origin.y = position.y + forward.y * 2.0;
      origin.z = position.z + forward.z * 2.0;
      dir.x = forward.x;
      dir.y = forward.y;
      dir.z = forward.z;

      if (!raycastAim(origin, dir, state.mines, config.arena, hit, result)) {
        line.visible = false;
        highlight.visible = false;
        return;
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

      const mine = result.mineIndex >= 0 ? state.mines[result.mineIndex] : undefined;
      if (mine && mine.active) {
        lineMaterial.color.setHex(0xff2244);
        lineMaterial.opacity = 0.85;
        const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
        highlight.position.set(
          mine.position.x + mine.bobAxis.x * bob,
          mine.position.y + mine.bobAxis.y * bob,
          mine.position.z + mine.bobAxis.z * bob,
        );
        const r = mine.radius * MINE_HIT_RADIUS_SCALE;
        highlight.scale.set(r, r, r);
        highlight.visible = true;
      } else {
        lineMaterial.color.setHex(0x00ffff);
        lineMaterial.opacity = 0.3;
        highlight.visible = false;
      }
    },
  };
}
