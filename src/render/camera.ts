import * as THREE from 'three';
import type { ArenaConfig } from '../sim/config';

export interface ChaseCamera {
  update: (position: THREE.Vector3, orientation: THREE.Quaternion, velocity: THREE.Vector3, frameDt: number) => void;
  // Teleport straight to the follow pose instead of damping toward it.
  // Used when the ship teleports (death respawn / restart reset): damping
  // from the old location would sweep the camera through the core/walls.
  snap: (position: THREE.Vector3, orientation: THREE.Quaternion, velocity: THREE.Vector3) => void;
}

// First-order damping rate for the camera follow. The steady-state lag of
// a first-order follower tracking a target moving at velocity v is v / rate,
// so the desired position is led by velocity / rate: the camera then sits
// at the intended offset at constant velocity instead of trailing behind
// it. Without the lead, a wall bounce (velocity flips instantly, position
// and orientation do not) leaves the camera still travelling in the old
// direction while the ship reverses, so the camera swings past the ship
// and drops below its usual chase offset until the damping catches up.
const DAMPING_RATE = 8;

export function createChaseCamera(camera: THREE.PerspectiveCamera, arena: ArenaConfig): ChaseCamera {
  const desired = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  let initialized = false;

  // Keep the camera inside the playable shell: within the outer box and
  // out of the solid core, each shrunk/grown by the ship radius so the
  // camera never clips through a wall face. The desired offset
  // (-7 forward + 3.2 up, plus velocity lead) can point outward when the
  // ship is against a wall, so clamping the actual position is what
  // guarantees the camera stays in the arena.
  function clampToArena(position: THREE.Vector3): void {
    const margin = arena.shipRadius;
    position.x = Math.max(-(arena.outerHalf.x - margin), Math.min(arena.outerHalf.x - margin, position.x));
    position.y = Math.max(-(arena.outerHalf.y - margin), Math.min(arena.outerHalf.y - margin, position.y));
    position.z = Math.max(-(arena.outerHalf.z - margin), Math.min(arena.outerHalf.z - margin, position.z));

    const coreX = arena.coreHalf.x + margin;
    const coreY = arena.coreHalf.y + margin;
    const coreZ = arena.coreHalf.z + margin;
    if (Math.abs(position.x) < coreX && Math.abs(position.y) < coreY && Math.abs(position.z) < coreZ) {
      // Push out along the axis with the least penetration.
      const penX = coreX - Math.abs(position.x);
      const penY = coreY - Math.abs(position.y);
      const penZ = coreZ - Math.abs(position.z);
      if (penX <= penY && penX <= penZ) {
        position.x = position.x >= 0 ? coreX : -coreX;
      } else if (penY <= penZ) {
        position.y = position.y >= 0 ? coreY : -coreY;
      } else {
        position.z = position.z >= 0 ? coreZ : -coreZ;
      }
    }
  }

  function computeDesired(position: THREE.Vector3, orientation: THREE.Quaternion, velocity: THREE.Vector3): void {
    forward.set(0, 0, -1).applyQuaternion(orientation);
    up.set(0, 1, 0).applyQuaternion(orientation);
    desired.copy(position);
    desired.addScaledVector(forward, -7);
    desired.addScaledVector(up, 3.2);
    desired.addScaledVector(velocity, 1 / DAMPING_RATE);
  }

  return {
    update(position: THREE.Vector3, orientation: THREE.Quaternion, velocity: THREE.Vector3, frameDt: number): void {
      computeDesired(position, orientation, velocity);
      if (!initialized) {
        camera.position.copy(desired);
        initialized = true;
      } else {
        camera.position.lerp(desired, 1 - Math.exp(-DAMPING_RATE * frameDt));
      }
      clampToArena(camera.position);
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
    snap(position: THREE.Vector3, orientation: THREE.Quaternion, velocity: THREE.Vector3): void {
      computeDesired(position, orientation, velocity);
      camera.position.copy(desired);
      initialized = true;
      clampToArena(camera.position);
      lookTarget.copy(position);
      lookTarget.addScaledVector(forward, 10);
      camera.up.copy(up);
      camera.lookAt(lookTarget);
    },
  };
}
