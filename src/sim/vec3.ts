export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function createVec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function vec3Set(out: Vec3, x: number, y: number, z: number): void {
  out.x = x;
  out.y = y;
  out.z = z;
}

export function vec3Copy(out: Vec3, a: Vec3): void {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
}

export function vec3Zero(out: Vec3): void {
  out.x = 0;
  out.y = 0;
  out.z = 0;
}

export function vec3Add(out: Vec3, a: Vec3, b: Vec3): void {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
}

export function vec3Sub(out: Vec3, a: Vec3, b: Vec3): void {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
}

export function vec3Scale(out: Vec3, a: Vec3, s: number): void {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(out: Vec3, a: Vec3, b: Vec3): void {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
}

export function vec3LengthSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function vec3Length(a: Vec3): number {
  return Math.sqrt(vec3LengthSq(a));
}

export function vec3Normalize(out: Vec3, a: Vec3): boolean {
  const len = vec3Length(a);
  if (len < 1e-9) return false;
  out.x = a.x / len;
  out.y = a.y / len;
  out.z = a.z / len;
  return true;
}

export function vec3Lerp(out: Vec3, a: Vec3, b: Vec3, t: number): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
}

export function computeLeadTarget(
  out: Vec3,
  targetPos: Vec3,
  targetVel: Vec3,
  sourcePos: Vec3,
  projectileSpeed: number,
): void {
  if (projectileSpeed <= 0) {
    vec3Copy(out, targetPos);
    return;
  }
  const dx = targetPos.x - sourcePos.x;
  const dy = targetPos.y - sourcePos.y;
  const dz = targetPos.z - sourcePos.z;
  const t = Math.sqrt(dx * dx + dy * dy + dz * dz) / projectileSpeed;
  out.x = targetPos.x + targetVel.x * t;
  out.y = targetPos.y + targetVel.y * t;
  out.z = targetPos.z + targetVel.z * t;
}
