export const LOGO_LETTER_HEIGHT_FRACTION = 0.20;
export const LOGO_TARGET_WIDTH_FRACTION = 0.90;
export const LOGO_PAUSE_WIDTH_FRACTION = 0.75;
export const LOGO_FLY_DURATION = 0.85;
export const LOGO_SETTLE_DURATION = 0.45;
export const LOGO_PLANE_DISTANCE = 12;
export const LOGO_FLY_START_DEPTH = 5;
// Gap between the landed logo's baseline and the pause text below it,
// as a fraction of viewport height.
export const LOGO_PAUSE_TEXT_GAP_FRACTION = 0.04;

// Core cube half-extent (arena.ts core faces are 20 u across, centred on
// the origin) and the SCORE line's placement on its faces (vectorFont.ts
// LINE_SPACING / GLYPH_HEIGHT, coreHud.ts puts SCORE at +LINE_SPACING).
// The landed logo is centred in the empty band above SCORE on the +Z
// face: midway between the top of the SCORE glyphs and the top edge of
// the face, at x = 0, on the face plane z = LOGO_CORE_HALF.
export const LOGO_CORE_HALF = 10;
export const LOGO_SCORE_LINE_OFFSET = 3.4;
export const LOGO_SCORE_GLYPH_HEIGHT = 2.2;
export const LOGO_ANCHOR_Y =
  (LOGO_SCORE_LINE_OFFSET + LOGO_SCORE_GLYPH_HEIGHT / 2 + LOGO_CORE_HALF) / 2; // 7.25
// Fraction of the projected cube-face width the landed logo may span,
// leaving the remaining margin split evenly left/right of the face.
export const LOGO_CUBE_FIT_FRACTION = 0.8;

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function easeOutCubic(t: number): number {
  const c = 1 - clamp01(t);
  return 1 - c * c * c;
}

// Every letter shares this one progress value, so the whole row flies
// in at the same time and stays on the same horizontal line throughout.
export function letterProgress(elapsed: number, duration: number): number {
  return clamp01(elapsed / duration);
}

// Decay of the settling pulse from the moment the logo lands: 1 at
// age 0, ~0.05 one LOGO_SETTLE_DURATION later, 0 before the landing.
export function settlePulse(age: number): number {
  if (age < 0) return 0;
  return Math.max(0, Math.exp(-3 * age / LOGO_SETTLE_DURATION));
}

export interface LogoLayoutInput {
  aspect: number;
  visibleHeight: number;
  advances: readonly number[];
  letterHeight: number;
  targetWidthFraction?: number;
  // Absolute target width in logo-plane units; takes precedence over
  // targetWidthFraction (used for the projected cube-face fit).
  targetWidth?: number;
}

export interface LogoLayout {
  scale: number;
  positions: number[];
}

export function computeLogoLayout(input: LogoLayoutInput, out?: LogoLayout): LogoLayout {
  const { aspect, visibleHeight, advances } = input;
  // letterHeight is part of the plan signature; advances are already scaled
  // to it, so the layout math does not need it directly.
  void input.letterHeight;
  const visibleWidth = visibleHeight * aspect;
  const targetWidth =
    input.targetWidth !== undefined && input.targetWidth > 0
      ? input.targetWidth
      : (input.targetWidthFraction ?? LOGO_TARGET_WIDTH_FRACTION) * visibleWidth;

  const layout: LogoLayout = out ?? { scale: 1, positions: [] };
  const positions = layout.positions;
  positions.length = 0;
  if (advances.length === 0) {
    layout.scale = 1;
    return layout;
  }

  let total = 0;
  for (const advance of advances) total += advance;

  if (advances.length === 1) {
    if (total > targetWidth) {
      layout.scale = targetWidth / total;
      positions.push(-targetWidth / 2);
      return layout;
    }
    layout.scale = 1;
    positions.push(-total / 2);
    return layout;
  }

  if (total > targetWidth) {
    const scale = targetWidth / total;
    let x = -targetWidth / 2;
    for (const advance of advances) {
      positions.push(x);
      x += advance * scale;
    }
    layout.scale = scale;
    return layout;
  }

  const scale = 1;
  const extraPerGap = (targetWidth - total) / (advances.length - 1);
  let x = -targetWidth / 2;
  for (let i = 0; i < advances.length; i++) {
    positions.push(x);
    // Every advance except the last absorbs one share of the extra width,
    // so the last letter's right edge lands at +targetWidth / 2.
    x += (advances[i] as number) + (i < advances.length - 1 ? extraPerGap : 0);
  }
  layout.scale = scale;
  return layout;
}

export function letterFlyY(
  progress: number,
  visibleHeight: number,
  letterHeight: number,
  landY = 0,
): number {
  // Letters land with their baseline (geometry y = 0) at landY, having
  // travelled one letter-height below the viewport bottom from there.
  return landY - (visibleHeight / 2 + letterHeight) * (1 - easeOutCubic(progress));
}

export function letterFlyDepth(
  progress: number,
  startDepth = LOGO_FLY_START_DEPTH,
  endDepth = LOGO_PLANE_DISTANCE,
): number {
  return startDepth + (endDepth - startDepth) * easeOutCubic(progress);
}

export interface LogoLocalPose {
  x: number;
  y: number;
  z: number;
}

// Convert an apparent (logo-plane) position at the given depth into a
// local pose. X uses centre-zoom about the landing centre: the centre's
// screen position stays fixed (its local coordinate is back-projected by
// depth / planeDistance), but offsets from the centre are used
// uncompressed, so on screen they magnify by planeDistance / depth.
// Y is back-projected exactly as before (apparent baseline position
// fixed), so the rise/visibility behaviour is unchanged.
export function apparentToLogoLocal(
  x: number,
  y: number,
  depth: number,
  planeDistance: number,
  out: LogoLocalPose,
  centerX = 0,
): LogoLocalPose {
  out.x = centerX * depth / planeDistance + (x - centerX);
  out.y = y * depth / planeDistance;
  out.z = planeDistance - depth;
  return out;
}

export interface LogoPlanePoint {
  x: number;
  y: number;
}

// Project a camera-space point onto the logo plane, planeDistance units
// in front of the camera (camera-space z = -planeDistance). Returns null
// when the point is behind (or on) the camera plane.
export function projectPointToLogoPlane(
  camX: number,
  camY: number,
  camZ: number,
  planeDistance: number,
): LogoPlanePoint | null {
  if (camZ >= -1e-6) return null;
  const scale = planeDistance / -camZ;
  return { x: camX * scale, y: camY * scale };
}

export interface LogoLanding {
  // Logo-plane coordinates of the centre of the landed row (cap-height
  // centre, not the baseline).
  centerX: number;
  centerY: number;
  targetWidth: number;
}

// Decide where the landed row sits on the logo plane. When the +Z core
// face is in view, anchor/left/right are its projected points: the row
// centres on the anchor (midway between SCORE and the face top) and
// spans LOGO_CUBE_FIT_FRACTION of the projected face width, leaving
// equal margins at both sides. Any missing point, a non-positive face
// width, or an anchor outside the visible area falls back to the
// screen-centred layout at fallbackTargetWidth.
export function computeLogoLanding(
  anchor: LogoPlanePoint | null,
  left: LogoPlanePoint | null,
  right: LogoPlanePoint | null,
  visibleWidth: number,
  visibleHeight: number,
  fallbackTargetWidth: number,
): LogoLanding {
  const fallback: LogoLanding = { centerX: 0, centerY: 0, targetWidth: fallbackTargetWidth };
  if (!anchor || !left || !right) return fallback;
  if (Math.abs(anchor.x) > visibleWidth / 2 || Math.abs(anchor.y) > visibleHeight / 2) {
    return fallback;
  }
  const faceWidth = Math.abs(right.x - left.x);
  if (!(faceWidth > 0)) return fallback;
  return {
    centerX: anchor.x,
    centerY: anchor.y,
    targetWidth: LOGO_CUBE_FIT_FRACTION * faceWidth,
  };
}

// Screen-centred landing for the static pause logo: always centred
// on the screen at a fixed fraction of the viewport width, ignoring
// the core-face anchor (whose projected width is unbounded when the
// camera is close to the core).
export function pausedLogoLanding(visibleWidth: number): LogoLanding {
  return { centerX: 0, centerY: 0, targetWidth: LOGO_PAUSE_WIDTH_FRACTION * visibleWidth };
}

// Screen fraction (0 = top, 1 = bottom) of the top edge of the pause
// text placed just below the landed logo. Logo-plane y is up-positive
// with the origin at screen centre, so a logo centre at landY sits at
// fraction 0.5 - landY / visibleHeight down the screen; the text must
// clear the logo's bottom edge, half a letter height below its centre
// (geometry is centred on y = 0, so landY is the centre, not the
// baseline — omitting the half-height term puts the text inside the
// letters).
export function logoTextTopFraction(landY: number, visibleHeight: number): number {
  if (!(visibleHeight > 0)) return 0.64;
  return (
    0.5 -
    landY / visibleHeight +
    0.5 * LOGO_LETTER_HEIGHT_FRACTION +
    LOGO_PAUSE_TEXT_GAP_FRACTION
  );
}
