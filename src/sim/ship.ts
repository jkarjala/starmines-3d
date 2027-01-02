import type { SimConfig } from './config';
import { rescaleAimAxis } from './input';
import type { InputState } from './input';
import { quatIdentity, quatMultiply, quatNormalize, quatRotateVec, quatSetAxisAngle, quatSlerp } from './quat';
import type { Quat } from './quat';
import { vec3Add, vec3Scale, vec3Zero } from './vec3';
import type { Vec3 } from './vec3';

export interface ShipState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  fireCooldown: number;
  alive: boolean;
  spawnShieldTimer: number;
  spawnShieldPending: boolean;
  shieldFlashTimer: number;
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

// Slab test: does segment a->b pass through the interior of the
// axis-aligned box [-h, h]^3? The box is shrunk by 1e-4 so a segment
// that only touches a face at an endpoint (ship resting on a core
// face, moving away) does not count as a hit.
function segmentHitsCoreInterior(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  hx: number, hy: number, hz: number,
): boolean {
  const eps = 1e-4;
  hx -= eps;
  hy -= eps;
  hz -= eps;
  let tmin = 0;
  let tmax = 1;
  const axes: Array<[number, number, number]> = [
    [ax, bx - ax, hx],
    [ay, by - ay, hy],
    [az, bz - az, hz],
  ];
  for (const [a, d, h] of axes) {
    if (Math.abs(d) < 1e-12) {
      if (a < -h || a > h) return false;
      continue;
    }
    let t1 = (-h - a) / d;
    let t2 = (h - a) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return false;
  }
  return true;
}

// Pick the auto-steer target into `out`: the spawn point when the
// straight segment from the ship clears the inner core (grown by the
// ship radius), otherwise the first detour point on a coordinate axis
// at spawn distance whose segment from the ship clears the core.
// Returns true when `out` is the spawn point. Stateless: recomputed
// each step, so the ship heads straight for spawn as soon as the
// direct line clears (e.g. after an escape leg along -Z).
function steerTarget(ship: ShipState, config: SimConfig, out: Vec3): boolean {
  const spawn = config.spawnPosition;
  const hx = config.arena.coreHalf.x + config.arena.shipRadius;
  const hy = config.arena.coreHalf.y + config.arena.shipRadius;
  const hz = config.arena.coreHalf.z + config.arena.shipRadius;
  const p = ship.position;
  if (!segmentHitsCoreInterior(p.x, p.y, p.z, spawn.x, spawn.y, spawn.z, hx, hy, hz)) {
    out.x = spawn.x;
    out.y = spawn.y;
    out.z = spawn.z;
    return true;
  }
  const d = Math.max(
    Math.abs(spawn.x), Math.abs(spawn.y), Math.abs(spawn.z),
    hx + 4, hy + 4, hz + 4,
  );
  const candidates: Array<[number, number, number]> = [
    [d, 0, 0], [0, d, 0], [-d, 0, 0], [0, -d, 0], [0, 0, d], [0, 0, -d],
  ];
  for (const [cx, cy, cz] of candidates) {
    if (cx === spawn.x && cy === spawn.y && cz === spawn.z) continue;
    if (!segmentHitsCoreInterior(p.x, p.y, p.z, cx, cy, cz, hx, hy, hz)) {
      out.x = cx;
      out.y = cy;
      out.z = cz;
      return false;
    }
  }
  // No clear detour (should not happen from a legal position): head
  // for spawn anyway; pushOutOfCore below keeps the ship out.
  out.x = spawn.x;
  out.y = spawn.y;
  out.z = spawn.z;
  return true;
}

// Push a position out of the physical core box (coreHalf + shipRadius)
// along the axis of least penetration. Safety net for grazing segments;
// the detour routing in steerTarget avoids the core in the first place.
function pushOutOfCore(position: Vec3, config: SimConfig): void {
  const hx = config.arena.coreHalf.x + config.arena.shipRadius;
  const hy = config.arena.coreHalf.y + config.arena.shipRadius;
  const hz = config.arena.coreHalf.z + config.arena.shipRadius;
  if (Math.abs(position.x) >= hx || Math.abs(position.y) >= hy || Math.abs(position.z) >= hz) return;
  const px = hx - Math.abs(position.x);
  const py = hy - Math.abs(position.y);
  const pz = hz - Math.abs(position.z);
  if (px <= py && px <= pz) {
    position.x = position.x < 0 ? -hx : hx;
  } else if (py <= pz) {
    position.y = position.y < 0 ? -hy : hy;
  } else {
    position.z = position.z < 0 ? -hz : hz;
  }
}

// Fanfare auto-steer: fly the ship back to the standard spawn
// position/orientation, ignoring player input. Position approaches
// the target exponentially (rate autoSteerRate, capped at
// autoSteerMaxSpeed) and orientation slerps to spawnOrientation at
// the same rate, so the ship arrives settled and near-stationary
// within the fanfare window. Velocity is set from the actual
// displacement, so render interpolation and the camera lead track
// the flight. The path detours around the inner core (see
// steerTarget) and never runs collideArenaSphere.
export function autoSteerShip(ship: ShipState, dt: number, config: SimConfig, scratch: ShipScratch): void {
  if (dt <= 0) return;
  const isSpawn = steerTarget(ship, config, scratch.tmpVec);
  const dx = scratch.tmpVec.x - ship.position.x;
  const dy = scratch.tmpVec.y - ship.position.y;
  const dz = scratch.tmpVec.z - ship.position.z;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const factor = 1 - Math.exp(-config.autoSteerRate * dt);
  quatSlerp(scratch.tmpQuat, ship.orientation, config.spawnOrientation, factor);
  ship.orientation.x = scratch.tmpQuat.x;
  ship.orientation.y = scratch.tmpQuat.y;
  ship.orientation.z = scratch.tmpQuat.z;
  ship.orientation.w = scratch.tmpQuat.w;
  if (length < 1e-9) {
    vec3Zero(ship.velocity);
    return;
  }
  if (isSpawn && length < 0.1) {
    ship.position.x = config.spawnPosition.x;
    ship.position.y = config.spawnPosition.y;
    ship.position.z = config.spawnPosition.z;
    ship.orientation.x = config.spawnOrientation.x;
    ship.orientation.y = config.spawnOrientation.y;
    ship.orientation.z = config.spawnOrientation.z;
    ship.orientation.w = config.spawnOrientation.w;
    vec3Zero(ship.velocity);
    return;
  }
  let step = length * factor;
  const maxStep = config.autoSteerMaxSpeed * dt;
  if (step > maxStep) step = maxStep;
  if (step > length) step = length;
  const s = step / length;
  const oldX = ship.position.x;
  const oldY = ship.position.y;
  const oldZ = ship.position.z;
  ship.position.x += dx * s;
  ship.position.y += dy * s;
  ship.position.z += dz * s;
  pushOutOfCore(ship.position, config);
  ship.velocity.x = (ship.position.x - oldX) / dt;
  ship.velocity.y = (ship.position.y - oldY) / dt;
  ship.velocity.z = (ship.position.z - oldZ) / dt;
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
  ship.spawnShieldTimer = 0;
  // Shield arms in stepSim on the first step after spawnHoldTimer
  // reaches 0 (first input step on initial load / when fanfare hold
  // ends on wave advance), not immediately.
  ship.spawnShieldPending = true;
  ship.shieldFlashTimer = 0;
}
