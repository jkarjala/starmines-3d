import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import { bossCurrentRadius } from '../sim/boss';
import { enemyCurrentRadius } from '../sim/enemies';
import { MINE_BOB_AMPLITUDE, MINE_HIT_RADIUS_SCALE, mineCurrentRadius } from '../sim/mines';
import type { Vec3 } from '../sim/vec3';
import { raycastAim } from './aim';
import type { AimResult } from './aim';

export interface Sightline {
  sync: (position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState, input: InputState) => void;
}

// 3D aiming laser: a line from the ship nose (interpolated render
// pose, the same pose as the ship mesh and camera) directly to
// input.aimTargetPoint — the point the chase-camera ray hit, computed
// in main.ts. The HUD reticle, this beam, and fired laser bolts
// (input.aimDir) therefore converge on the exact same 3D spot.
// When the camera ray hits a mine, the line brightens in mine red and
// a wireframe sphere at the mine's bobbed center (hit radius)
// highlights the target. Hidden by default: shown only while
// input.showSightline is set (debug toggle, key L), and only when
// pointer-locked. Falls back to a forward raycast if aimTargetPoint
// was never computed (e.g. first frame before main.ts runs updateAim).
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
  const result: AimResult = { mineIndex: -1, enemyIndex: -1, bossHit: false };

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

      let hitMineIndex = input.aimHitMineIndex;
      let hitEnemyIndex = input.aimHitEnemyIndex;
      let hitBoss = input.aimHitBoss;
      if (input.aimTargetPoint.x === 0 && input.aimTargetPoint.y === 0 && input.aimTargetPoint.z === 0) {
        // No convergence point yet: raycast along forward from the nose.
        dir.x = forward.x;
        dir.y = forward.y;
        dir.z = forward.z;
        if (!raycastAim(origin, dir, state.mines, state.enemies, config, hit, result, state.boss)) {
          line.visible = false;
          highlight.visible = false;
          return;
        }
        hitMineIndex = result.mineIndex;
        hitEnemyIndex = result.enemyIndex;
        hitBoss = result.bossHit;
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

      const mine = hitMineIndex >= 0 ? state.mines[hitMineIndex] : undefined;
      if (mine && mine.active) {
        lineMaterial.color.setHex(0xff2244);
        highlightMaterial.color.setHex(0xff2244);
        lineMaterial.opacity = 0.85;
        const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
        highlight.position.set(
          mine.position.x + mine.bobAxis.x * bob,
          mine.position.y + mine.bobAxis.y * bob,
          mine.position.z + mine.bobAxis.z * bob,
        );
        const r = mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
        highlight.scale.set(r, r, r);
        highlight.visible = true;
      } else if (hitEnemyIndex >= 0 && state.enemies[hitEnemyIndex]?.active) {
        const enemy = state.enemies[hitEnemyIndex];
        if (!enemy) {
          lineMaterial.color.setHex(0x00ffff);
          lineMaterial.opacity = 0.3;
          highlight.visible = false;
        } else {
          const hunterColor = enemy.kind === 'skirmisher' ? 0xff00aa : 0xff6600;
          lineMaterial.color.setHex(hunterColor);
          lineMaterial.opacity = 0.85;
          highlightMaterial.color.setHex(hunterColor);
          highlight.position.set(enemy.position.x, enemy.position.y, enemy.position.z);
          const hunterRadius = enemyCurrentRadius(enemy, config);
          highlight.scale.set(hunterRadius, hunterRadius, hunterRadius);
          highlight.visible = true;
        }
      } else if (hitBoss && state.boss.active) {
        // A launched mine hit reports bossHit too: highlight the mine
        // whose surface the hit point lies on, else the boss sphere.
        const launchedRadius = config.bossMineRadius * MINE_HIT_RADIUS_SCALE;
        let bossMine: { x: number; y: number; z: number } | undefined;
        for (let i = 0; i < state.boss.mines.length; i++) {
          const mine = state.boss.mines[i];
          if (!mine || mine.state !== 'launched') continue;
          const dx = hit.x - mine.position.x;
          const dy = hit.y - mine.position.y;
          const dz = hit.z - mine.position.z;
          if (Math.abs(Math.sqrt(dx * dx + dy * dy + dz * dz) - launchedRadius) < 0.1) {
            bossMine = mine.position;
            break;
          }
        }
        lineMaterial.color.setHex(0xff8800);
        lineMaterial.opacity = 0.85;
        highlightMaterial.color.setHex(0xff8800);
        if (bossMine) {
          highlight.position.set(bossMine.x, bossMine.y, bossMine.z);
          highlight.scale.set(launchedRadius, launchedRadius, launchedRadius);
        } else {
          highlight.position.set(state.boss.position.x, state.boss.position.y, state.boss.position.z);
          const bossRadius = bossCurrentRadius(state.boss, config);
          highlight.scale.set(bossRadius, bossRadius, bossRadius);
        }
        highlight.visible = true;
      } else {
        lineMaterial.color.setHex(0x00ffff);
        lineMaterial.opacity = 0.3;
        highlight.visible = false;
      }
    },
  };
}
