export const BASE_FOV_DEGREES = 75;
export const REFERENCE_ASPECT = 16 / 9;

// Vertical FOV for a viewport aspect, capped so the horizontal FOV never
// exceeds its value at REFERENCE_ASPECT. Aspects at or below the reference
// (including portrait/narrow) keep the base FOV unchanged.
export function verticalFovForAspect(aspect: number): number {
  if (!(aspect > 0) || aspect <= REFERENCE_ASPECT) {
    return BASE_FOV_DEGREES;
  }
  return 2 * (Math.atan(Math.tan((BASE_FOV_DEGREES * Math.PI) / 360) * REFERENCE_ASPECT / aspect) * 180 / Math.PI);
}
