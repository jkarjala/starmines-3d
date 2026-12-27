import type { SimConfig } from './config';
import { rescaleAimAxis } from './input';
import type { InputState } from './input';
import { quatIdentity, quatMultiply, quatNormalize, quatRotateVec, quatSetAxisAngle } from './quat';
import type { Quat } from './quat';
import { vec3Add, vec3Scale, vec3Zero } from './vec3';
import type { Vec3 } from './vec3';

export interface ShipState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  fireCooldown: number;
  alive: boolean;
}

export interface ShipScratch {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  accel: Vec3;
  deltaQuat: Quat;
  tmpQuat: Quat;
  tmpVec: Vec3;
}

export function createShipScratch(): ShipScratch {
  return {
    forward: { x: 0, y: 0, z: -1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    accel: { x: 0, y: 0, z: 0 },
    deltaQuat: { x: 0, y: 0, z: 0, w: 1 },
    tmpQuat: { x: 0, y: 0, z: 0, w: 1 },
    tmpVec: { x: 0, y: 0, z: 0 },
  };
}

const AXIS_FORWARD: Vec3 = { x: 0, y: 0, z: -1 };
const AXIS_RIGHT: Vec3 = { x: 1, y: 0, z: 0 };
const AXIS_UP: Vec3 = { x: 0, y: 1, z: 0 };

export function shipForward(out: Vec3, ship: ShipState): void {
  quatRotateVec(out, ship.orientation, AXIS_FORWARD);
}

export function shipRight(out: Vec3, ship: ShipState): void {
  quatRotateVec(out, ship.orientation, AXIS_RIGHT);
}

export function shipUp(out: Vec3, ship: ShipState): void {
  quatRotateVec(out, ship.orientation, AXIS_UP);
}

function applyLocalRotation(ship: ShipState, scratch: ShipScratch, axis: Vec3, angle: number): void {
  if (angle === 0) return;
  quatSetAxisAngle(scratch.deltaQuat, axis, angle);
  quatMultiply(scratch.tmpQuat, ship.orientation, scratch.deltaQuat);
  ship.orientation.x = scratch.tmpQuat.x;
  ship.orientation.y = scratch.tmpQuat.y;
  ship.orientation.z = scratch.tmpQuat.z;
  ship.orientation.w = scratch.tmpQuat.w;
}

export function integrateShip(
  ship: ShipState,
  input: InputState,
  dt: number,
  config: SimConfig,
  scratch: ShipScratch,
): void {
  // (1) Proportional pitch / yaw from the virtual gimbal cursor.
  // Deadzone + rescale [0.06..1] -> [0..1] per axis, then turn at a
  // rate proportional to the rescaled offset. applyLocalRotation
  // right-multiplies (q * delta), so the delta axis must be the
  // *local* axis: rotating it into world space first would apply the
  // rotation about q * axis (double-rotated). Positive aimX (mouse
  // right) yaws right (negative angle about local up); positive aimY
  // (mouse up) pitches up (positive angle about local right).
  const yaw = rescaleAimAxis(input.aimX);
  if (yaw !== 0) {
    applyLocalRotation(ship, scratch, AXIS_UP, -yaw * config.yawRate * dt);
  }
  const pitch = rescaleAimAxis(input.aimY);
  if (pitch !== 0) {
    applyLocalRotation(ship, scratch, AXIS_RIGHT, pitch * config.pitchRate * dt);
  }

  // (2) Q/E roll around local forward.
  if (input.rollLeft || input.rollRight) {
    const angle = (input.rollRight ? 1 : -1) * config.rollRate * dt;
    applyLocalRotation(ship, scratch, AXIS_FORWARD, angle);
  }

  // (3) Auto-level: damp roll only toward world-up.
  if (input.autoLevel) {
    quatRotateVec(scratch.right, ship.orientation, AXIS_RIGHT);
    quatRotateVec(scratch.up, ship.orientation, AXIS_UP);
    const correction = Math.atan2(scratch.right.y, scratch.up.y);
    const maxStep = config.autoLevelRate * dt;
    const clamped = correction > maxStep ? maxStep : correction < -maxStep ? -maxStep : correction;
    if (clamped !== 0) {
      applyLocalRotation(ship, scratch, AXIS_FORWARD, clamped);
    }
  }

  // (4) Thrust along local axes.
  quatRotateVec(scratch.forward, ship.orientation, AXIS_FORWARD);
  quatRotateVec(scratch.right, ship.orientation, AXIS_RIGHT);
  quatRotateVec(scratch.up, ship.orientation, AXIS_UP);
  vec3Zero(scratch.accel);
  if (input.forward) {
    vec3Scale(scratch.tmpVec, scratch.forward, config.thrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  if (input.back) {
    vec3Scale(scratch.tmpVec, scratch.forward, -config.thrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  if (input.strafeRight) {
    vec3Scale(scratch.tmpVec, scratch.right, config.strafeThrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  if (input.strafeLeft) {
    vec3Scale(scratch.tmpVec, scratch.right, -config.strafeThrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  if (input.up) {
    vec3Scale(scratch.tmpVec, scratch.up, config.strafeThrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  if (input.down) {
    vec3Scale(scratch.tmpVec, scratch.up, -config.strafeThrust);
    vec3Add(scratch.accel, scratch.accel, scratch.tmpVec);
  }
  ship.velocity.x += scratch.accel.x * dt;
  ship.velocity.y += scratch.accel.y * dt;
  ship.velocity.z += scratch.accel.z * dt;

  // (5) Brake.
  if (input.brake) {
    const factor = Math.exp(-config.brakeLambda * dt);
    ship.velocity.x *= factor;
    ship.velocity.y *= factor;
    ship.velocity.z *= factor;
  }

  // (6) Integrate position.
  ship.position.x += ship.velocity.x * dt;
  ship.position.y += ship.velocity.y * dt;
  ship.position.z += ship.velocity.z * dt;

  // (7) Normalize orientation.
  quatNormalize(scratch.tmpQuat, ship.orientation);
  ship.orientation.x = scratch.tmpQuat.x;
  ship.orientation.y = scratch.tmpQuat.y;
  ship.orientation.z = scratch.tmpQuat.z;
  ship.orientation.w = scratch.tmpQuat.w;
}

export function respawnShip(ship: ShipState, config: SimConfig): void {
  ship.position.x = config.spawnPosition.x;
  ship.position.y = config.spawnPosition.y;
  ship.position.z = config.spawnPosition.z;
  ship.velocity.x = 0;
  ship.velocity.y = 0;
  ship.velocity.z = 0;
  quatIdentity(ship.orientation);
  ship.fireCooldown = 0;
  ship.alive = true;
}
