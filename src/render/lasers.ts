import * as THREE from 'three';
import type { SimState } from '../sim/game';
import type { Vec3 } from '../sim/vec3';

export interface LaserRenderer {
  sync: (state: SimState, prevPositions: readonly THREE.Vector3[], prevActive: readonly boolean[], alpha: number) => void;
}

// Render-time position of a laser between the previous and current sim
// tick, matching the ship's render interpolation in main.ts. A laser
// that was inactive in the previous tick (just spawned) has no previous
// position to interpolate from, so it renders at its current (spawn)
// position. `alpha` is the accumulator remainder / dt, clamped to [0, 1].
export function laserRenderPosition(
  prev: Vec3,
  current: Vec3,
  prevActive: boolean,
  alpha: number,
  out: Vec3,
): void {
  if (!prevActive) {
    out.x = current.x;
    out.y = current.y;
    out.z = current.z;
    return;
  }
  const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  out.x = prev.x + (current.x - prev.x) * t;
  out.y = prev.y + (current.y - prev.y) * t;
  out.z = prev.z + (current.z - prev.z) * t;
}

export function createLaserRenderer(scene: THREE.Scene, poolSize: number): LaserRenderer {
  const geometry = new THREE.BoxGeometry(0.12, 0.12, 1.6);
  const material = new THREE.MeshBasicMaterial({ color: 0xff3366 });
  const meshes: THREE.Mesh[] = [];
  for (let i = 0; i < poolSize; i++) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    scene.add(mesh);
    meshes.push(mesh);
  }

  const scratchDir = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchPos: Vec3 = { x: 0, y: 0, z: 0 };
  const zAxis = new THREE.Vector3(0, 0, 1);

  return {
    sync(state: SimState, prevPositions: readonly THREE.Vector3[], prevActive: readonly boolean[], alpha: number): void {
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const laser = state.lasers[i];
        if (!mesh || !laser) continue;
        mesh.visible = laser.active;
        if (!laser.active) continue;
        const prev = prevPositions[i];
        laserRenderPosition(prev ?? laser.position, laser.position, prevActive[i] ?? false, alpha, scratchPos);
        mesh.position.set(scratchPos.x, scratchPos.y, scratchPos.z);
        scratchDir.set(laser.velocity.x, laser.velocity.y, laser.velocity.z);
        if (scratchDir.lengthSq() > 1e-9) {
          scratchDir.normalize();
          scratchQuat.setFromUnitVectors(zAxis, scratchDir);
          mesh.quaternion.copy(scratchQuat);
        }
      }
    },
  };
}
