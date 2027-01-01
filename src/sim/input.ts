import type { Vec3 } from './vec3';

// Virtual gimbal cursor: normalized screen-space offset in [-1, 1] on
// each axis, clamped to the unit circle. Mouse movement accumulates
// into it (see pointerLockInput); ship steering is proportional to it.
export const CURSOR_SENSITIVITY = 0.0025; // cursor units per pixel

// Touch stick: displacement from the finger-down anchor beyond this
// (px) sets the corresponding thrust/strafe boolean.
export const TOUCH_STICK_DEADZONE_PX = 12;

// Touch aim: cursor units per px for right-half drag deltas (~1.6x mouse).
export const TOUCH_AIM_SENSITIVITY = 0.004;

// A right-half tap fires only if released within this duration and
// displacement from the anchor.
export const TAP_MAX_DURATION_MS = 250;
export const TAP_MAX_MOVEMENT_PX = 12;

// How long a tap pulses `firing` (the 0.25 s fireInterval prevents
// duplicate lasers from a single pulse).
export const TAP_FIRE_PULSE_MS = 50;

// |aim| below this (per axis) produces zero turn rate, so flying
// straight is effortless. Values in [deadzone, 1] rescale to [0, 1].
export const AIM_DEADZONE = 0.06;

// Max angle between ship forward and the gimbal aim direction. Lasers
// always fire forward within this cone (enforced in main.ts).
export const AIM_CONE_MAX_ANGLE = (35 * Math.PI) / 180;

// Cone around the camera ray through the reticle within which a mover's
// predicted centre may be selected as PIP 2 (see PIP 2 fields below).
export const PIP_CONE_ANGLE = (10 * Math.PI) / 180;

// Max laser travel: laserLife * laserSpeed (1.2 s * 90 u/s).
export const MAX_LASER_RANGE = 108;

export interface InputState {
  forward: boolean;
  back: boolean;
  strafeLeft: boolean;
  strafeRight: boolean;
  up: boolean;
  down: boolean;
  rollLeft: boolean;
  rollRight: boolean;
  brake: boolean;
  firing: boolean;
  autoLevel: boolean;
  // Debug-only: 3D laser sight visibility. Hidden by default,
  // toggled with L (deliberately not shown in on-screen controls).
  showSightline: boolean;
  // Virtual cursor, [-1, 1] each axis, length <= 1. Positive aimX is
  // right, positive aimY is up (mouse up increases aimY).
  aimX: number;
  aimY: number;
  // World-space unit direction lasers fire along, computed in main.ts
  // from the chase-camera ray toward aimTargetPoint and clamped to a
  // 35° cone of ship forward. Defaults to ship forward (-Z).
  aimDir: Vec3;
  // World-space point the camera ray hit (mine or arena wall, clamped
  // to MAX_LASER_RANGE). The HUD reticle, the 3D aiming beam, and
  // aimDir all converge on this point.
  aimTargetPoint: Vec3;
  // Whether the camera ray hit a mine (and which pool slot, -1 = none).
  aimHitMine: boolean;
  aimHitMineIndex: number;
  // Whether the camera ray hit a hunter (and which pool slot, -1 = none).
  aimHitEnemy: boolean;
  aimHitEnemyIndex: number;
  // Whether the camera ray hit the boss sphere or a launched boss mine.
  aimHitBoss: boolean;
  // PIP 2 (predictive lead indicator) fields, selected in main.ts:updateAim.
  pipActive: boolean; // a PIP 2 was selected this updateAim call
  pipLocked: boolean; // reticle ray hits the selected PIP's predicted sphere
  pipKind: 'mine' | 'skirmisher' | 'lancer' | 'boss' | 'launched' | 'bolt';
  pipIndex: number; // pool index; -1 for the boss sphere
  pipPosition: Vec3; // predicted centre
  pipRadius: number; // hit radius at prediction
  pipCurrentPosition: Vec3; // targeted object's current effective centre
  // (bobbed for mines); dashed-line start
  locked: boolean;
  // Set on first touch (see src/input/touchInput.ts); used only for the
  // controls-hint text swap.
  touchMode: boolean;
}

export function createInputState(): InputState {
  return {
    forward: false,
    back: false,
    strafeLeft: false,
    strafeRight: false,
    up: false,
    down: false,
    rollLeft: false,
    rollRight: false,
    brake: false,
    firing: false,
    autoLevel: false,
    showSightline: false,
    aimX: 0,
    aimY: 0,
    aimDir: { x: 0, y: 0, z: -1 },
    aimTargetPoint: { x: 0, y: 0, z: 0 },
    aimHitMine: false,
    aimHitMineIndex: -1,
    aimHitEnemy: false,
    aimHitEnemyIndex: -1,
    aimHitBoss: false,
    pipActive: false,
    pipLocked: false,
    pipKind: 'mine',
    pipIndex: -1,
    pipPosition: { x: 0, y: 0, z: 0 },
    pipRadius: 0,
    pipCurrentPosition: { x: 0, y: 0, z: 0 },
    locked: false,
    touchMode: false,
  };
}

export function resetInputState(input: InputState): void {
  input.forward = false;
  input.back = false;
  input.strafeLeft = false;
  input.strafeRight = false;
  input.up = false;
  input.down = false;
  input.rollLeft = false;
  input.rollRight = false;
  input.brake = false;
  input.firing = false;
  input.autoLevel = false;
  input.showSightline = false;
  input.aimX = 0;
  input.aimY = 0;
  input.aimDir.x = 0;
  input.aimDir.y = 0;
  input.aimDir.z = -1;
  input.aimTargetPoint.x = 0;
  input.aimTargetPoint.y = 0;
  input.aimTargetPoint.z = 0;
  input.aimHitMine = false;
  input.aimHitMineIndex = -1;
  input.aimHitEnemy = false;
  input.aimHitEnemyIndex = -1;
  input.aimHitBoss = false;
  input.pipActive = false;
  input.pipLocked = false;
  input.pipKind = 'mine';
  input.pipIndex = -1;
  input.pipPosition.x = 0;
  input.pipPosition.y = 0;
  input.pipPosition.z = 0;
  input.pipRadius = 0;
  input.pipCurrentPosition.x = 0;
  input.pipCurrentPosition.y = 0;
  input.pipCurrentPosition.z = 0;
  input.locked = false;
  input.touchMode = false;
}

// Clear every transient control (thrust, brake, fire, aim cursor) so a
// pause (tab switch, window blur) never resumes with a stuck key or
// finger. Persistent preferences (autoLevel, showSightline, touchMode)
// and the lock flag are left untouched.
export function clearTransientInput(input: InputState): void {
  input.forward = false;
  input.back = false;
  input.strafeLeft = false;
  input.strafeRight = false;
  input.up = false;
  input.down = false;
  input.rollLeft = false;
  input.rollRight = false;
  input.brake = false;
  input.firing = false;
  input.aimX = 0;
  input.aimY = 0;
  input.aimHitBoss = false;
  input.pipActive = false;
  input.pipLocked = false;
}

// Accumulate one mouse movement into the virtual cursor and clamp the
// result to the unit circle (length <= 1). Mouse up (negative dy)
// increases aimY.
export function applyAimDelta(input: InputState, dx: number, dy: number, sensitivity: number): void {
  input.aimX += dx * sensitivity;
  input.aimY -= dy * sensitivity;
  const lenSq = input.aimX * input.aimX + input.aimY * input.aimY;
  if (lenSq > 1) {
    const len = Math.sqrt(lenSq);
    input.aimX /= len;
    input.aimY /= len;
  }
}

// Map a left-half touch displacement from its anchor to the four
// thrust/strafe booleans. Screen coords: dy negative = finger up.
// Both axes are independent, so diagonals work. Pure, no allocation.
export function applyTouchStick(
  input: InputState,
  dx: number,
  dy: number,
  deadzone: number = TOUCH_STICK_DEADZONE_PX,
): void {
  input.forward = dy < -deadzone;
  input.back = dy > deadzone;
  input.strafeLeft = dx < -deadzone;
  input.strafeRight = dx > deadzone;
}

// Whether a right-half touch counts as a tap: strictly under both
// bounds.
export function isTap(
  durationMs: number,
  maxDisplacementPx: number,
  maxDurationMs: number = TAP_MAX_DURATION_MS,
  maxMovementPx: number = TAP_MAX_MOVEMENT_PX,
): boolean {
  return durationMs < maxDurationMs && maxDisplacementPx < maxMovementPx;
}

// Deadzone + rescale for one cursor axis: |v| < deadzone -> 0,
// otherwise sign * (|v| - deadzone) / (1 - deadzone), clamped to
// [-1, 1]. At |v| = 1 the result is exactly +/-1.
export function rescaleAimAxis(value: number, deadzone: number = AIM_DEADZONE): number {
  const abs = Math.abs(value);
  if (abs < deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  const clamped = scaled > 1 ? 1 : scaled;
  return value < 0 ? -clamped : clamped;
}
