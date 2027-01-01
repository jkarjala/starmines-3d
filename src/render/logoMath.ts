export const LOGO_LETTER_HEIGHT_FRACTION = 0.20;
export const LOGO_TARGET_WIDTH_FRACTION = 0.90;
export const LOGO_FLY_DURATION = 0.85;
export const LOGO_FLY_STAGGER = 0.07;
export const LOGO_PLANE_DISTANCE = 12;
export const LOGO_EXTRUDE_DEPTH_FRACTION = 0.12;

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function easeOutCubic(t: number): number {
  const c = 1 - clamp01(t);
  return 1 - c * c * c;
}

export function letterProgress(
  elapsed: number,
  index: number,
  duration: number,
  stagger: number,
): number {
  return clamp01((elapsed - index * stagger) / duration);
}

export interface LogoLayoutInput {
  aspect: number;
  visibleHeight: number;
  advances: readonly number[];
  letterHeight: number;
  targetWidthFraction?: number;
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
  const targetWidth = (input.targetWidthFraction ?? LOGO_TARGET_WIDTH_FRACTION) * visibleWidth;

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
