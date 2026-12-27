import { describe, expect, it } from 'vitest';
import { WallFaceId, collideArenaSphere, computeProximity, createWallFaces, laserHitsArena, recordLaserImpact, rippleIntensity } from './arena';
import { DEFAULT_CONFIG } from './config';
import { createVec3 } from './vec3';

const arena = DEFAULT_CONFIG.arena;
const r = arena.shipRadius;

function setup(pos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }) {
  return { position: createVec3(pos.x, pos.y, pos.z), velocity: createVec3(vel.x, vel.y, vel.z), faces: createWallFaces() };
}

describe('collideArenaSphere outer', () => {
  const cases: Array<{ name: string; pos: any; vel: any; face: WallFaceId; axis: 'x' | 'y' | 'z'; sign: 1 | -1 }> = [
    { name: 'PosX', pos: { x: 39.5, y: 0, z: 0 }, vel: { x: 10, y: 0, z: 0 }, face: WallFaceId.OuterPosX, axis: 'x', sign: 1 },
    { name: 'NegX', pos: { x: -39.5, y: 0, z: 0 }, vel: { x: -10, y: 0, z: 0 }, face: WallFaceId.OuterNegX, axis: 'x', sign: -1 },
    { name: 'PosY', pos: { x: 0, y: 39.5, z: 0 }, vel: { x: 0, y: 10, z: 0 }, face: WallFaceId.OuterPosY, axis: 'y', sign: 1 },
    { name: 'NegY', pos: { x: 0, y: -39.5, z: 0 }, vel: { x: 0, y: -10, z: 0 }, face: WallFaceId.OuterNegY, axis: 'y', sign: -1 },
    { name: 'PosZ', pos: { x: 0, y: 0, z: 39.5 }, vel: { x: 0, y: 0, z: 10 }, face: WallFaceId.OuterPosZ, axis: 'z', sign: 1 },
    { name: 'NegZ', pos: { x: 0, y: 0, z: -39.5 }, vel: { x: 0, y: 0, z: -10 }, face: WallFaceId.OuterNegZ, axis: 'z', sign: -1 },
  ];
  for (const c of cases) {
    it(`bounces ${c.name}`, () => {
      const s = setup(c.pos, c.vel);
      collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
      expect(s.position[c.axis]).toBeCloseTo(c.sign * (40 - r));
      expect(s.velocity[c.axis]).toBeCloseTo(-c.sign * 10);
      expect(s.faces[c.face]?.flash).toBe(1);
      expect(s.faces[c.face]?.flashAge).toBe(0);
      for (const f of s.faces) if (f.id !== c.face) expect(f.flash).toBe(0);
    });
  }

  it('no bounce inside corridor', () => {
    const s = setup({ x: 20, y: 20, z: 20 }, { x: 10, y: 10, z: 10 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.position).toEqual({ x: 20, y: 20, z: 20 });
    expect(s.velocity).toEqual({ x: 10, y: 10, z: 10 });
    expect(s.faces.every((f) => f.flash === 0)).toBe(true);
  });

  it('clamps but does not reflect or flash when moving away', () => {
    const s = setup({ x: 39.5, y: 0, z: 0 }, { x: -10, y: 0, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.position.x).toBeCloseTo(40 - r);
    expect(s.velocity.x).toBe(-10);
    expect(s.faces[WallFaceId.OuterPosX]?.flash).toBe(0);
  });
});

describe('collideArenaSphere core', () => {
  const cases: Array<{ name: string; pos: any; vel: any; face: WallFaceId; axis: 'x' | 'y' | 'z'; sign: 1 | -1 }> = [
    { name: 'PosX', pos: { x: 11.0, y: 0, z: 0 }, vel: { x: -10, y: 0, z: 0 }, face: WallFaceId.CorePosX, axis: 'x', sign: 1 },
    { name: 'NegX', pos: { x: -11.0, y: 0, z: 0 }, vel: { x: 10, y: 0, z: 0 }, face: WallFaceId.CoreNegX, axis: 'x', sign: -1 },
    { name: 'PosY', pos: { x: 0, y: 11.0, z: 0 }, vel: { x: 0, y: -10, z: 0 }, face: WallFaceId.CorePosY, axis: 'y', sign: 1 },
    { name: 'NegY', pos: { x: 0, y: -11.0, z: 0 }, vel: { x: 0, y: 10, z: 0 }, face: WallFaceId.CoreNegY, axis: 'y', sign: -1 },
    { name: 'PosZ', pos: { x: 0, y: 0, z: 11.0 }, vel: { x: 0, y: 0, z: -10 }, face: WallFaceId.CorePosZ, axis: 'z', sign: 1 },
    { name: 'NegZ', pos: { x: 0, y: 0, z: -11.0 }, vel: { x: 0, y: 0, z: 10 }, face: WallFaceId.CoreNegZ, axis: 'z', sign: -1 },
  ];
  for (const c of cases) {
    it(`bounces ${c.name}`, () => {
      const s = setup(c.pos, c.vel);
      collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
      expect(s.position[c.axis]).toBeCloseTo(c.sign * (10 + r));
      // Other axes must stay put: a face hit must not eject the ship
      // to a grown-box corner.
      for (const other of ['x', 'y', 'z'] as const) {
        if (other !== c.axis) expect(s.position[other]).toBe(0);
      }
      expect(s.velocity[c.axis]).toBeCloseTo(c.sign * 10);
      expect(s.faces[c.face]?.flash).toBe(1);
      expect(s.faces[c.face]?.flashAge).toBe(0);
      for (const f of s.faces) if (f.id !== c.face) expect(f.flash).toBe(0);
    });
  }

  it('corner: reflects both penetrated axes in one call', () => {
    const s = setup({ x: 11.0, y: 11.0, z: 0 }, { x: -10, y: -10, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.position.x).toBeCloseTo(10 + r);
    expect(s.position.y).toBeCloseTo(10 + r);
    expect(s.velocity.x).toBe(10);
    expect(s.velocity.y).toBe(10);
    expect(s.position.z).toBe(0);
    expect(s.faces[WallFaceId.CorePosX]?.flash).toBe(1);
    expect(s.faces[WallFaceId.CorePosY]?.flash).toBe(1);
  });

  it('does not bounce beside the core (other axis outside core range)', () => {
    const s = setup({ x: 5, y: 20, z: 0 }, { x: -10, y: 0, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.position).toEqual({ x: 5, y: 20, z: 0 });
    expect(s.velocity.x).toBe(-10);
    expect(s.faces.every((f) => f.flash === 0)).toBe(true);
  });
});

describe('computeProximity', () => {
  it('0 at gap >= 12, 1 at contact, 0.5 at gap 6', () => {
    const faces = createWallFaces();
    // OuterPosX: gap = (40 - 1.2) - x. x=22.8 => gap 16.2 => 0
    computeProximity(createVec3(22.8, 0, 0), r, arena, faces);
    expect(faces[WallFaceId.OuterPosX]?.proximity).toBe(0);
    // x = 38.8 - 6 = 32.8 => gap 6 => 0.5
    computeProximity(createVec3(32.8, 0, 0), r, arena, faces);
    expect(faces[WallFaceId.OuterPosX]?.proximity).toBeCloseTo(0.5);
    // x = 38.8 => gap 0 => 1
    computeProximity(createVec3(38.8, 0, 0), r, arena, faces);
    expect(faces[WallFaceId.OuterPosX]?.proximity).toBe(1);
  });

  it('per-face independence: core face vs outer face', () => {
    const faces = createWallFaces();
    // x=17.2 => CorePosX gap = 17.2 - 11.2 = 6 => 0.5; OuterPosX gap large => 0
    computeProximity(createVec3(17.2, 0, 0), r, arena, faces);
    expect(faces[WallFaceId.CorePosX]?.proximity).toBeCloseTo(0.5);
    expect(faces[WallFaceId.OuterPosX]?.proximity).toBe(0);
    // Negative side: x=-17.2 => CoreNegX gap 6
    computeProximity(createVec3(-17.2, 0, 0), r, arena, faces);
    expect(faces[WallFaceId.CoreNegX]?.proximity).toBeCloseTo(0.5);
    expect(faces[WallFaceId.CorePosX]?.proximity).toBe(0);
  });
});

describe('rippleIntensity', () => {
  // speed 10, width 2, maxRadius 10, fadeRate 2: front radius r = age * 10,
  // front peak is exp(-fadeRate * age) on the front (distance == r).
  it('front peak fades with age (1 at age 0, exp(-fadeRate * age) on the front)', () => {
    expect(rippleIntensity(0, 0, 10, 2, 10, 2)).toBe(1);
    expect(rippleIntensity(5, 0.5, 10, 2, 10, 2)).toBeCloseTo(Math.exp(-1));
    expect(rippleIntensity(10, 1, 10, 2, 10, 2)).toBeCloseTo(Math.exp(-2));
  });

  it('Gaussian falloff away from the front, scaled by the fade envelope', () => {
    // One width either side of the front (r = 5): exp(-0.5) * exp(-1).
    expect(rippleIntensity(7, 0.5, 10, 2, 10, 2)).toBeCloseTo(Math.exp(-1.5));
    expect(rippleIntensity(3, 0.5, 10, 2, 10, 2)).toBeCloseTo(Math.exp(-1.5));
    // Two widths ahead: exp(-2) * exp(-1).
    expect(rippleIntensity(9, 0.5, 10, 2, 10, 2)).toBeCloseTo(Math.exp(-3));
  });

  it('trail behind the front is below the front peak and decreases with age', () => {
    // At the centre the front Gaussian is negligible, so the trail
    // dominates: 0.4 * (1 - 0/r) * exp(-2.5 * age).
    const young = rippleIntensity(0, 0.5, 10, 2, 10, 2);
    const old = rippleIntensity(0, 1, 10, 2, 10, 2);
    expect(young).toBeCloseTo(0.4 * Math.exp(-2.5 * 0.5));
    expect(old).toBeCloseTo(0.4 * Math.exp(-2.5));
    expect(young).toBeLessThan(1);
    expect(old).toBeLessThan(young);
    // Trail is interior only: at the front itself the peak wins.
    expect(rippleIntensity(5, 0.5, 10, 2, 10, 2)).toBeGreaterThan(young);
  });

  it('returns 0 beyond maxRadius', () => {
    expect(rippleIntensity(11, 0.5, 10, 2, 10, 2)).toBe(0);
    expect(rippleIntensity(10.1, 0.5, 10, 2, 10, 2)).toBe(0);
  });

  it('fades instead of vanishing once the front passes maxRadius', () => {
    // No hard cutoff at r > maxRadius: interior vertices keep a dim
    // trail/front tail that decreases monotonically with age.
    expect(rippleIntensity(0, 1.1, 10, 2, 10, 2)).toBeCloseTo(0.4 * Math.exp(-2.5 * 1.1));
    expect(rippleIntensity(5, 1.1, 10, 2, 10, 2)).toBeGreaterThan(0);
    expect(rippleIntensity(5, 1.1, 10, 2, 10, 2)).toBeLessThan(rippleIntensity(5, 1, 10, 2, 10, 2));
    const values = [0.5, 1, 1.5, 2].map((age) => rippleIntensity(5, age, 10, 2, 10, 2));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThan(values[i - 1]!);
  });

  it('age 0 lights only distance ~ 0', () => {
    expect(rippleIntensity(0, 0, 10, 2, 10, 2)).toBe(1);
    expect(rippleIntensity(10, 0, 10, 2, 10, 2)).toBeLessThan(0.001);
    expect(rippleIntensity(5, 0, 10, 2, 10, 2)).toBeLessThan(0.1);
  });

  it('returns 0 for negative age or negative fadeRate', () => {
    expect(rippleIntensity(0, -0.1, 10, 2, 10, 2)).toBe(0);
    expect(rippleIntensity(0, 0, 10, 2, 10, -1)).toBe(0);
  });
});

describe('arena config defaults', () => {
  it('ripple fades at 2/s and the outer grid is faint', () => {
    expect(DEFAULT_CONFIG.arena.rippleFadeRate).toBe(2);
    expect(DEFAULT_CONFIG.arena.outerGridBaseIntensity).toBe(0.01);
    expect(DEFAULT_CONFIG.arena.outerGridProximityIntensity).toBe(0.04);
  });
});

describe('bounce report', () => {
  it('reports the pre-reflection speed on a bounce, 0 otherwise', () => {
    const s = setup({ x: 39.5, y: 0, z: 0 }, { x: 20, y: 0, z: 0 });
    const bounce = { speed: 0 };
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces, bounce);
    expect(bounce.speed).toBe(20);

    const away = setup({ x: 39.5, y: 0, z: 0 }, { x: -10, y: 0, z: 0 });
    const noBounce = { speed: 0 };
    collideArenaSphere(away.position, away.velocity, r, arena, away.faces, noBounce);
    expect(noBounce.speed).toBe(0);

    const corner = setup({ x: 11.0, y: 11.0, z: 0 }, { x: -10, y: -25, z: 0 });
    const cornerBounce = { speed: 0 };
    collideArenaSphere(corner.position, corner.velocity, r, arena, corner.faces, cornerBounce);
    expect(cornerBounce.speed).toBe(25); // largest reflected component
  });
});

describe('bounce resets flashAge', () => {
  it('resets a previously aged flashAge to 0 on bounce', () => {
    const s = setup({ x: 39.5, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
    const face = s.faces[WallFaceId.OuterPosX];
    if (face) face.flashAge = 0.3;
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(face?.flash).toBe(1);
    expect(face?.flashAge).toBe(0);
  });
});

describe('bounce flashPoint', () => {
  it('records the clamped position on an outer bounce', () => {
    const s = setup({ x: 39.5, y: 3, z: -2 }, { x: 10, y: 0, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.faces[WallFaceId.OuterPosX]?.flash).toBe(1);
    expect(s.faces[WallFaceId.OuterPosX]?.flashPoint).toEqual({ x: 40 - r, y: 3, z: -2 });
  });

  it('core corner: both faces get their own flashPoint', () => {
    const s = setup({ x: 11.0, y: 11.0, z: 0 }, { x: -10, y: -10, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.faces[WallFaceId.CorePosX]?.flash).toBe(1);
    expect(s.faces[WallFaceId.CorePosY]?.flash).toBe(1);
    expect(s.faces[WallFaceId.CorePosX]?.flashPoint.x).toBeCloseTo(10 + r);
    expect(s.faces[WallFaceId.CorePosY]?.flashPoint.y).toBeCloseTo(10 + r);
    expect(s.faces[WallFaceId.CorePosX]?.flashPoint.z).toBe(0);
    expect(s.faces[WallFaceId.CorePosY]?.flashPoint.z).toBe(0);
  });

  it('does not record a flashPoint when clamping without reflecting', () => {
    const s = setup({ x: 39.5, y: 3, z: -2 }, { x: -10, y: 0, z: 0 });
    collideArenaSphere(s.position, s.velocity, r, arena, s.faces);
    expect(s.faces[WallFaceId.OuterPosX]?.flash).toBe(0);
    expect(s.faces[WallFaceId.OuterPosX]?.flashPoint).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('recordLaserImpact', () => {
  it('head-on hit records the exact plane, not the overshot position', () => {
    const faces = createWallFaces();
    recordLaserImpact(createVec3(39.9, 3, -2), createVec3(41.4, 3, -2), arena, faces);
    expect(faces[WallFaceId.OuterPosX]?.laserFlash).toBe(1);
    expect(faces[WallFaceId.OuterPosX]?.laserFlashPoint).toEqual({ x: 40, y: 3, z: -2 });
    for (const f of faces) if (f.id !== WallFaceId.OuterPosX) expect(f.laserFlash).toBe(0);
  });

  it('diagonal hit records exact tangential coordinates', () => {
    const faces = createWallFaces();
    recordLaserImpact(createVec3(39.9, 0, 0), createVec3(41.4, 0.5, -0.25), arena, faces);
    const point = faces[WallFaceId.OuterPosX]?.laserFlashPoint;
    expect(point?.x).toBeCloseTo(40);
    expect(point?.y).toBeCloseTo(0.5 * (0.1 / 1.5));
    expect(point?.z).toBeCloseTo(-0.25 * (0.1 / 1.5));
  });

  it('corner hit sets both faces', () => {
    const faces = createWallFaces();
    recordLaserImpact(createVec3(39.9, 39.9, 0), createVec3(41.4, 41.4, 0), arena, faces);
    expect(faces[WallFaceId.OuterPosX]?.laserFlash).toBe(1);
    expect(faces[WallFaceId.OuterPosY]?.laserFlash).toBe(1);
    expect(faces[WallFaceId.OuterPosX]?.laserFlashPoint).toEqual({ x: 40, y: 40, z: 0 });
    expect(faces[WallFaceId.OuterPosY]?.laserFlashPoint).toEqual({ x: 40, y: 40, z: 0 });
  });

  it('ignores core-only and in-corridor segments, and stationary axes', () => {
    const faces = createWallFaces();
    recordLaserImpact(createVec3(0, 0, 11), createVec3(0, 0, 9.5), arena, faces);
    recordLaserImpact(createVec3(20, 0, 20), createVec3(20, 0, 20), arena, faces);
    recordLaserImpact(createVec3(40, 0, 0), createVec3(40, 0, 0), arena, faces);
    expect(faces.every((f) => f.laserFlash === 0)).toBe(true);
  });

  it('does not touch bounce flash state', () => {
    const faces = createWallFaces();
    const face = faces[WallFaceId.OuterPosX];
    if (face) {
      face.flash = 0.5;
      face.flashPoint = { x: 1, y: 2, z: 3 };
    }
    recordLaserImpact(createVec3(39.9, 0, 0), createVec3(41.4, 0, 0), arena, faces);
    expect(face?.flash).toBe(0.5);
    expect(face?.flashPoint).toEqual({ x: 1, y: 2, z: 3 });
    expect(face?.laserFlash).toBe(1);
  });
});

describe('laserHitsArena', () => {
  it('inside outer, inside core, corridor', () => {
    expect(laserHitsArena(createVec3(41, 0, 0), arena)).toBe(true);
    expect(laserHitsArena(createVec3(0, -41, 0), arena)).toBe(true);
    expect(laserHitsArena(createVec3(0, 0, 0), arena)).toBe(true);
    expect(laserHitsArena(createVec3(9, 9, 9), arena)).toBe(true);
    expect(laserHitsArena(createVec3(20, 0, 0), arena)).toBe(false);
    expect(laserHitsArena(createVec3(0, 0, 28), arena)).toBe(false);
    expect(laserHitsArena(createVec3(11, 0, 0), arena)).toBe(false);
  });
});
