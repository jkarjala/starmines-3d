import { describe, expect, it } from 'vitest';
import { WallFaceId, collideArenaSphere, computeProximity, createWallFaces, laserHitsArena } from './arena';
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
