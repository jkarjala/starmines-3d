import type { ArenaConfig } from './config';
import type { Vec3 } from './vec3';

export enum WallFaceId {
  OuterNegX = 0,
  OuterPosX = 1,
  OuterNegY = 2,
  OuterPosY = 3,
  OuterNegZ = 4,
  OuterPosZ = 5,
  CoreNegX = 6,
  CorePosX = 7,
  CoreNegY = 8,
  CorePosY = 9,
  CoreNegZ = 10,
  CorePosZ = 11,
}

export interface WallFaceState {
  id: WallFaceId;
  proximity: number;
  flash: number;
  flashAge: number;
  flashPoint: Vec3;
  laserFlash: number;
  laserFlashPoint: Vec3;
}

export function createWallFaces(): WallFaceState[] {
  const faces: WallFaceState[] = [];
  for (let i = 0; i < 12; i++) {
    faces.push({
      id: i as WallFaceId,
      proximity: 0,
      flash: 0,
      flashAge: 0,
      flashPoint: { x: 0, y: 0, z: 0 },
      laserFlash: 0,
      laserFlashPoint: { x: 0, y: 0, z: 0 },
    });
  }
  return faces;
}

export function rippleIntensity(
  distance: number,
  age: number,
  speed: number,
  width: number,
  maxRadius: number,
  fadeRate: number,
): number {
  if (age < 0 || distance > maxRadius || width <= 0 || fadeRate < 0) return 0;
  const r = age * speed;
  // No hard cutoff once the front passes maxRadius: the Gaussian recedes
  // from interior vertices and the exp(-fadeRate * age) envelope dims the
  // front, so the ripple fades out instead of vanishing in one tick.
  const front = Math.exp(-0.5 * ((distance - r) / width) ** 2) * Math.exp(-fadeRate * age);
  let trail = 0;
  if (r > 0 && distance < r) {
    trail = 0.4 * (1 - distance / r) * Math.exp(-2.5 * age);
  }
  return Math.max(front, trail);
}

function recordFlash(face: WallFaceState, position: Vec3): void {
  face.flash = 1;
  face.flashAge = 0;
  face.flashPoint.x = position.x;
  face.flashPoint.y = position.y;
  face.flashPoint.z = position.z;
}

export function recordLaserImpact(
  prevPosition: Vec3,
  nextPosition: Vec3,
  arena: ArenaConfig,
  faces: WallFaceState[],
): void {
  for (let axis = 0 as Axis; axis < 3; axis = (axis + 1) as Axis) {
    const prev = getAxis(prevPosition, axis);
    const next = getAxis(nextPosition, axis);
    const half = getAxis(arena.outerHalf, axis);
    if (Math.abs(next) < half) continue;
    if (next === prev) continue;
    const sign = next >= 0 ? 1 : -1;
    let t = (sign * half - prev) / (next - prev);
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const face = faces[faceIdFor(axis, sign, false)];
    if (!face) continue;
    face.laserFlash = 1;
    face.laserFlashPoint.x = prevPosition.x + (nextPosition.x - prevPosition.x) * t;
    face.laserFlashPoint.y = prevPosition.y + (nextPosition.y - prevPosition.y) * t;
    face.laserFlashPoint.z = prevPosition.z + (nextPosition.z - prevPosition.z) * t;
  }
}

type Axis = 0 | 1 | 2;

function getAxis(v: Vec3, axis: Axis): number {
  return axis === 0 ? v.x : axis === 1 ? v.y : v.z;
}

function setAxis(v: Vec3, axis: Axis, value: number): void {
  if (axis === 0) v.x = value;
  else if (axis === 1) v.y = value;
  else v.z = value;
}

function faceIdFor(axis: Axis, sign: number, core: boolean): WallFaceId {
  // Outer: NegX 0, PosX 1, NegY 2, PosY 3, NegZ 4, PosZ 5
  // Core:  NegX 6, PosX 7, NegY 8, PosY 9, NegZ 10, PosZ 11
  const base = core ? 6 : 0;
  return (base + axis * 2 + (sign > 0 ? 1 : 0)) as WallFaceId;
}

// Optional out-param for the caller (ship only): the largest
// pre-reflection velocity component magnitude across any axis that
// actually reflected this call, or 0 when nothing reflected. The
// caller must zero `speed` before the call; mine bounces pass no
// out-param and report nothing.
export interface BounceReport {
  speed: number;
}

function noteBounce(bounce: BounceReport | undefined, speed: number): void {
  if (bounce && speed > bounce.speed) bounce.speed = speed;
}

export function collideArenaSphere(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  arena: ArenaConfig,
  faces: WallFaceState[],
  bounce?: BounceReport,
): void {
  // Outer box: clamp each axis independently.
  for (let axis = 0 as Axis; axis < 3; axis = (axis + 1) as Axis) {
    const limit = getAxis(arena.outerHalf, axis) - radius;
    const pos = getAxis(position, axis);
    if (pos > limit) {
      setAxis(position, axis, limit);
      if (getAxis(velocity, axis) > 0) {
        noteBounce(bounce, getAxis(velocity, axis));
        setAxis(velocity, axis, -getAxis(velocity, axis));
        const face = faces[faceIdFor(axis, 1, false)];
        if (face) recordFlash(face, position);
      }
    } else if (pos < -limit) {
      setAxis(position, axis, -limit);
      if (getAxis(velocity, axis) < 0) {
        noteBounce(bounce, -getAxis(velocity, axis));
        setAxis(velocity, axis, -getAxis(velocity, axis));
        const face = faces[faceIdFor(axis, -1, false)];
        if (face) recordFlash(face, position);
      }
    }
  }

  // Core: only when inside the core box grown by radius on all axes.
  // Then clamp only axes whose center has crossed the face plane
  // (|pos| > coreHalf) and reflect velocity toward-core components.
  // Clamping every axis would eject the ship to a grown-box corner on a
  // plain face hit (e.g. (11, 0, 0) -> (11.2, 11.2, 11.2)). This handles
  // face hits and corner/edge hits in one call, while leaving ships
  // beside the core (other axis outside) untouched.
  const insideCore =
    Math.abs(position.x) < arena.coreHalf.x + radius &&
    Math.abs(position.y) < arena.coreHalf.y + radius &&
    Math.abs(position.z) < arena.coreHalf.z + radius;
  if (insideCore) {
    for (let axis = 0 as Axis; axis < 3; axis = (axis + 1) as Axis) {
      const limit = getAxis(arena.coreHalf, axis) + radius;
      const pos = getAxis(position, axis);
      if (Math.abs(pos) > getAxis(arena.coreHalf, axis) && Math.abs(pos) < limit) {
        const sign = pos >= 0 ? 1 : -1;
        setAxis(position, axis, sign * limit);
        const vel = getAxis(velocity, axis);
        // Moving toward the core: on the positive side vel < 0, on the
        // negative side vel > 0.
        if ((sign > 0 && vel < 0) || (sign < 0 && vel > 0)) {
          noteBounce(bounce, Math.abs(vel));
          setAxis(velocity, axis, -vel);
          const face = faces[faceIdFor(axis, sign, true)];
          if (face) recordFlash(face, position);
        }
      }
    }
  }
}

export function laserHitsArena(position: Vec3, arena: ArenaConfig): boolean {
  if (
    Math.abs(position.x) >= arena.outerHalf.x ||
    Math.abs(position.y) >= arena.outerHalf.y ||
    Math.abs(position.z) >= arena.outerHalf.z
  ) {
    return true;
  }
  if (
    Math.abs(position.x) <= arena.coreHalf.x &&
    Math.abs(position.y) <= arena.coreHalf.y &&
    Math.abs(position.z) <= arena.coreHalf.z
  ) {
    return true;
  }
  return false;
}

function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function proximityForGap(gap: number, warningRange: number): number {
  return smoothstep(1 - gap / warningRange);
}

export function computeProximity(
  position: Vec3,
  radius: number,
  arena: ArenaConfig,
  faces: WallFaceState[],
): void {
  const outerX = arena.outerHalf.x - radius;
  const outerY = arena.outerHalf.y - radius;
  const outerZ = arena.outerHalf.z - radius;
  const w = arena.warningRange;

  const set = (id: WallFaceId, gap: number): void => {
    const face = faces[id];
    if (face) face.proximity = proximityForGap(gap, w);
  };

  // Outer gaps: distance from ship surface to the face plane.
  set(WallFaceId.OuterNegX, position.x + outerX);
  set(WallFaceId.OuterPosX, outerX - position.x);
  set(WallFaceId.OuterNegY, position.y + outerY);
  set(WallFaceId.OuterPosY, outerY - position.y);
  set(WallFaceId.OuterNegZ, position.z + outerZ);
  set(WallFaceId.OuterPosZ, outerZ - position.z);
  // Core gaps: |pos - facePlane| - radius, per face (not |pos| shared
  // by both faces on an axis), so only the approached face glows.
  set(WallFaceId.CoreNegX, Math.abs(position.x + arena.coreHalf.x) - radius);
  set(WallFaceId.CorePosX, Math.abs(position.x - arena.coreHalf.x) - radius);
  set(WallFaceId.CoreNegY, Math.abs(position.y + arena.coreHalf.y) - radius);
  set(WallFaceId.CorePosY, Math.abs(position.y - arena.coreHalf.y) - radius);
  set(WallFaceId.CoreNegZ, Math.abs(position.z + arena.coreHalf.z) - radius);
  set(WallFaceId.CorePosZ, Math.abs(position.z - arena.coreHalf.z) - radius);
}
