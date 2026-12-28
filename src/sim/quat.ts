import type { Vec3 } from './vec3';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function createQuat(x = 0, y = 0, z = 0, w = 1): Quat {
  return { x, y, z, w };
}

export function quatIdentity(out: Quat): void {
  out.x = 0;
  out.y = 0;
  out.z = 0;
  out.w = 1;
}

export function quatSetAxisAngle(out: Quat, axis: Vec3, angle: number): void {
  const half = angle * 0.5;
  const s = Math.sin(half);
  out.x = axis.x * s;
  out.y = axis.y * s;
  out.z = axis.z * s;
  out.w = Math.cos(half);
}

export function quatMultiply(out: Quat, a: Quat, b: Quat): void {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const aw = a.w;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  const bw = b.w;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
}

export function quatConjugate(out: Quat, q: Quat): void {
  out.x = -q.x;
  out.y = -q.y;
  out.z = -q.z;
  out.w = q.w;
}

export function quatNormalize(out: Quat, q: Quat): boolean {
  const norm = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (norm < 1e-9) return false;
  out.x = q.x / norm;
  out.y = q.y / norm;
  out.z = q.z / norm;
  out.w = q.w / norm;
  return true;
}

// Shortest-path spherical interpolation from a to b by t in [0, 1].
// Alias-safe (out may be a or b). Falls back to normalized lerp when
// the quats are nearly parallel.
export function quatSlerp(out: Quat, a: Quat, b: Quat, t: number): void {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    out.x = a.x + (bx - a.x) * t;
    out.y = a.y + (by - a.y) * t;
    out.z = a.z + (bz - a.z) * t;
    out.w = a.w + (bw - a.w) * t;
    quatNormalize(out, out);
    return;
  }
  const theta = Math.acos(dot < -1 ? -1 : dot > 1 ? 1 : dot);
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  out.x = wa * a.x + wb * bx;
  out.y = wa * a.y + wb * by;
  out.z = wa * a.z + wb * bz;
  out.w = wa * a.w + wb * bw;
}

// Quaternion rotating unit vector `from` onto unit vector `to`
// (shortest arc). Alias-safe: out may alias neither input in practice,
// but inputs are read before writing. Antiparallel inputs rotate pi
// about an arbitrary axis perpendicular to `from`.
export function quatFromUnitVectors(out: Quat, from: Vec3, to: Vec3): void {
  const dot = from.x * to.x + from.y * to.y + from.z * to.z;
  if (dot > 1 - 1e-9) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return;
  }
  if (dot < -1 + 1e-6) {
    // Pick the world axis least aligned with `from`, cross to get a
    // perpendicular rotation axis.
    const ax = Math.abs(from.x);
    const ay = Math.abs(from.y);
    const az = Math.abs(from.z);
    let axisX = 1;
    let axisY = 0;
    let axisZ = 0;
    if (ay <= ax && ay <= az) {
      axisX = 0;
      axisY = 1;
      axisZ = 0;
    } else if (az <= ax && az <= ay) {
      axisX = 0;
      axisY = 0;
      axisZ = 1;
    }
    let cx = from.y * axisZ - from.z * axisY;
    let cy = from.z * axisX - from.x * axisZ;
    let cz = from.x * axisY - from.y * axisX;
    const len = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (len < 1e-9) {
      cx = 1;
      cy = 0;
      cz = 0;
    } else {
      cx /= len;
      cy /= len;
      cz /= len;
    }
    out.x = cx;
    out.y = cy;
    out.z = cz;
    out.w = 0;
    return;
  }
  const cx = from.y * to.z - from.z * to.y;
  const cy = from.z * to.x - from.x * to.z;
  const cz = from.x * to.y - from.y * to.x;
  out.x = cx;
  out.y = cy;
  out.z = cz;
  out.w = 1 + dot;
  quatNormalize(out, out);
}

export function quatRotateVec(out: Vec3, q: Quat, v: Vec3): void {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  const vx = v.x;
  const vy = v.y;
  const vz = v.z;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
}
