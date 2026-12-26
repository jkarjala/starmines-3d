import * as THREE from 'three';

export interface ChaseCamera {
  update: (position: THREE.Vector3, orientation: THREE.Quaternion, frameDt: number) => void;
}

export function createChaseCamera(camera: THREE.PerspectiveCamera): ChaseCamera {
  const desired = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  let initialized = false;

  return {
    update(position: THREE.Vector3, orientation: THREE.Quaternion, frameDt: number): void {
      forward.set(0, 0, -1).applyQuaternion(orientation);
      up.set(0, 1, 0).applyQuaternion(orientation);
      desired.copy(position);
      desired.addScaledVector(forward, -7);
      desired.addScaledVector(up, 3.2);
      if (!initialized) {
        camera.position.copy(desired);
        initialized = true;
      } else {
        camera.position.lerp(desired, 1 - Math.exp(-8 * frameDt));
      }
      lookTarget.copy(position);
      lookTarget.addScaledVector(forward, 10);
      camera.lookAt(lookTarget);
    },
  };
}
