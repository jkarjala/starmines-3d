import * as THREE from 'three';
import type { SimState } from '../sim/game';

export interface LaserRenderer {
  sync: (state: SimState) => void;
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
  const zAxis = new THREE.Vector3(0, 0, 1);

  return {
    sync(state: SimState): void {
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const laser = state.lasers[i];
        if (!mesh || !laser) continue;
        mesh.visible = laser.active;
        if (!laser.active) continue;
        mesh.position.set(laser.position.x, laser.position.y, laser.position.z);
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
