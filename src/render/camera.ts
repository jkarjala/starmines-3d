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
      // Roll with the ship: Object3D.lookAt takes its up from camera.up
      // (it has no up parameter), so set it to the ship's local up first.
      // The camera's right axis then stays parallel to the ship's right
      // axis (the wing span), keeping the wings horizontal on screen at
      // any roll. The camera offset lies in the ship's forward/up plane,
      // so orthogonalizing `up` against the view direction in lookAt
      // leaves the right axis unchanged.
      camera.up.copy(up);
      camera.lookAt(lookTarget);
    },
  };
}
