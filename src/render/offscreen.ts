// THREE-free projection for off-screen target indicators.
// Camera-relative: the caller supplies an orthonormal basis (right, up,
// forward) extracted from the chase camera's matrixWorld. The forward
// vector must point where the camera looks (Three.js cameras look down
// their local -Z, so the caller negates matrixWorld column 2).

export const OFFSCREEN_EDGE_FRACTION = 0.92;

export interface OffscreenVec3 {
  x: number;
  y: number;
  z: number;
}

export interface OffscreenProjection {
  visible: boolean;
  ndcX: number;
  ndcY: number;
}

export interface OffscreenNdc {
  ndcX: number;
  ndcY: number;
}

function isFiniteVec(v: OffscreenVec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

// Project `target` relative to `cameraPosition` into camera NDC.
// `visible === false` means the target is on-screen (|ndcX| <= 1 and
// |ndcY| <= 1 with depth > 0) or the input is invalid (non-finite
// values, tanHalfFovY <= 0, aspect <= 0). Otherwise `visible === true`
// and (ndcX, ndcY) lies on the ring at OFFSCREEN_EDGE_FRACTION: the
// unclamped NDC direction is scaled uniformly by
// OFFSCREEN_EDGE_FRACTION / max(|ndcX|, |ndcY|) so arrows slide along
// the screen edges instead of bunching in the corners when clamped
// independently. Targets at or behind the camera plane (depth <= 0)
// are flipped before scaling so the arrow points the correct way; a
// target exactly on the camera axis at/behind the camera (no right/up
// component) defaults to straight down, (0, -OFFSCREEN_EDGE_FRACTION).
export function projectOffscreen(
  target: OffscreenVec3,
  cameraPosition: OffscreenVec3,
  right: OffscreenVec3,
  up: OffscreenVec3,
  forward: OffscreenVec3,
  tanHalfFovY: number,
  aspect: number,
  out: OffscreenProjection,
): void {
  if (
    !Number.isFinite(tanHalfFovY) ||
    !Number.isFinite(aspect) ||
    tanHalfFovY <= 0 ||
    aspect <= 0 ||
    !isFiniteVec(target) ||
    !isFiniteVec(cameraPosition) ||
    !isFiniteVec(right) ||
    !isFiniteVec(up) ||
    !isFiniteVec(forward)
  ) {
    out.visible = false;
    out.ndcX = 0;
    out.ndcY = 0;
    return;
  }

  const relX = target.x - cameraPosition.x;
  const relY = target.y - cameraPosition.y;
  const relZ = target.z - cameraPosition.z;
  const depth = relX * forward.x + relY * forward.y + relZ * forward.z;
  const x = relX * right.x + relY * right.y + relZ * right.z;
  const y = relX * up.x + relY * up.y + relZ * up.z;

  if (depth > 0) {
    const ndcX = x / (depth * tanHalfFovY * aspect);
    const ndcY = y / (depth * tanHalfFovY);
    if (Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1) {
      out.visible = false;
      out.ndcX = 0;
      out.ndcY = 0;
      return;
    }
    // Divide by |depth| first so a depth just above 0 yields a large
    // but finite NDC instead of overflowing through depth * tan.
    const invAbsDepth = 1 / depth;
    const scaledX = x * invAbsDepth / (tanHalfFovY * aspect);
    const scaledY = y * invAbsDepth / tanHalfFovY;
    if (Number.isFinite(scaledX) && Number.isFinite(scaledY) && (scaledX !== 0 || scaledY !== 0)) {
      const max = Math.max(Math.abs(scaledX), Math.abs(scaledY));
      if (Number.isFinite(max) && max > 0) {
        const scale = OFFSCREEN_EDGE_FRACTION / max;
        out.ndcX = scaledX * scale;
        out.ndcY = scaledY * scale;
        out.visible = true;
        return;
      }
    }
    // Fall through to the direction fallback (overflow / zero).
  }

  // Behind the camera plane (or exactly in it): flip the direction
  // computed with |depth|, then scale uniformly onto the edge ring.
  // The x === 0 && y === 0 case has no direction at all, so default
  // to straight down rather than producing NaN.
  if (x === 0 && y === 0) {
    out.visible = true;
    out.ndcX = 0;
    out.ndcY = -OFFSCREEN_EDGE_FRACTION;
    return;
  }
  if (depth !== 0) {
    const invAbsDepth = 1 / Math.abs(depth);
    const scaledX = x * invAbsDepth / (tanHalfFovY * aspect);
    const scaledY = y * invAbsDepth / tanHalfFovY;
    if (Number.isFinite(scaledX) && Number.isFinite(scaledY) && (scaledX !== 0 || scaledY !== 0)) {
      const sign = depth < 0 ? -1 : 1;
      const flippedX = scaledX * sign;
      const flippedY = scaledY * sign;
      const max = Math.max(Math.abs(flippedX), Math.abs(flippedY));
      if (Number.isFinite(max) && max > 0) {
        const scale = OFFSCREEN_EDGE_FRACTION / max;
        // `+ 0` normalises -0 (flipping a zero component) to 0.
        out.ndcX = flippedX * scale + 0;
        out.ndcY = flippedY * scale + 0;
        out.visible = true;
        return;
      }
    }
  }
  // depth === 0 (or overflow): the direction in the camera plane is
  // (x, y) itself; scale it uniformly onto the ring, unflipped.
  const max = Math.max(Math.abs(x), Math.abs(y));
  const scale = OFFSCREEN_EDGE_FRACTION / max;
  out.ndcX = x * scale;
  out.ndcY = y * scale;
  out.visible = true;
}

// Project `target` relative to `cameraPosition` into unclamped camera NDC.
// On success writes ndcX = x / (depth * tanHalfFovY * aspect) and
// ndcY = y / (depth * tanHalfFovY) into `out` and returns true. Returns
// false — leaving `out` untouched — for invalid input (non-finite values,
// tanHalfFovY <= 0, aspect <= 0), depth <= 0, or a non-finite result
// (e.g. overflow for a tiny depth with a large lateral offset).
export function projectToNdc(
  target: OffscreenVec3,
  cameraPosition: OffscreenVec3,
  right: OffscreenVec3,
  up: OffscreenVec3,
  forward: OffscreenVec3,
  tanHalfFovY: number,
  aspect: number,
  out: OffscreenNdc,
): boolean {
  if (
    !Number.isFinite(tanHalfFovY) ||
    !Number.isFinite(aspect) ||
    tanHalfFovY <= 0 ||
    aspect <= 0 ||
    !isFiniteVec(target) ||
    !isFiniteVec(cameraPosition) ||
    !isFiniteVec(right) ||
    !isFiniteVec(up) ||
    !isFiniteVec(forward)
  ) {
    return false;
  }

  const relX = target.x - cameraPosition.x;
  const relY = target.y - cameraPosition.y;
  const relZ = target.z - cameraPosition.z;
  const depth = relX * forward.x + relY * forward.y + relZ * forward.z;
  const x = relX * right.x + relY * right.y + relZ * right.z;
  const y = relX * up.x + relY * up.y + relZ * up.z;

  if (depth <= 0) {
    return false;
  }
  const ndcX = x / (depth * tanHalfFovY * aspect);
  const ndcY = y / (depth * tanHalfFovY);
  if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY)) {
    return false;
  }
  out.ndcX = ndcX;
  out.ndcY = ndcY;
  return true;
}

// Slab test: does segment from->to intersect the core AABB [-h, h]^3 at
// exact coreHalf? An endpoint inside the box counts as a hit, as does
// grazing contact (face / edge / corner). Same semantics as
// hasLineOfSight in src/sim/enemies.ts, with the return inverted.
export function segmentHitsCore(
  from: OffscreenVec3,
  to: OffscreenVec3,
  coreHalf: OffscreenVec3,
): boolean {
  if (
    Math.abs(from.x) <= coreHalf.x && Math.abs(from.y) <= coreHalf.y && Math.abs(from.z) <= coreHalf.z
  ) {
    return true;
  }
  if (
    Math.abs(to.x) <= coreHalf.x && Math.abs(to.y) <= coreHalf.y && Math.abs(to.z) <= coreHalf.z
  ) {
    return true;
  }
  let tmin = 0;
  let tmax = 1;
  for (let axis = 0; axis < 3; axis++) {
    const start = axis === 0 ? from.x : axis === 1 ? from.y : from.z;
    const end = axis === 0 ? to.x : axis === 1 ? to.y : to.z;
    const h = axis === 0 ? coreHalf.x : axis === 1 ? coreHalf.y : coreHalf.z;
    const d = end - start;
    if (Math.abs(d) < 1e-12) {
      // Parallel to this slab: outside it means the segment misses.
      if (start < -h || start > h) return false;
      continue;
    }
    let t1 = (-h - start) / d;
    let t2 = (h - start) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    // Empty interval: the segment misses the box.
    if (tmin > tmax) return false;
  }
  return true;
}
