import { describe, expect, it } from 'vitest';
import { createQuat, quatConjugate, quatFromUnitVectors, quatIdentity, quatMultiply, quatNormalize, quatRotateVec, quatSetAxisAngle, quatSlerp } from './quat';
import { createVec3 } from './vec3';

describe('quat', () => {
  it('identity rotation leaves vector unchanged', () => {
    const q = createQuat();
    quatIdentity(q);
    const out = createVec3();
    quatRotateVec(out, q, { x: 1, y: 2, z: 3 });
    expect(out).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('axis-angle 90 deg about Y maps -Z to -X', () => {
    const q = createQuat();
    quatSetAxisAngle(q, { x: 0, y: 1, z: 0 }, Math.PI / 2);
    const out = createVec3();
    quatRotateVec(out, q, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(-1);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(0);
  });

  it('axis-angle 90 deg about X maps -Z to +Y (pitch up)', () => {
    const q = createQuat();
    quatSetAxisAngle(q, { x: 1, y: 0, z: 0 }, Math.PI / 2);
    const out = createVec3();
    quatRotateVec(out, q, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(0);
    expect(out.y).toBeCloseTo(1);
    expect(out.z).toBeCloseTo(0);
  });

  it('multiply order: out = a * b applies b first', () => {
    const qx = createQuat();
    quatSetAxisAngle(qx, { x: 1, y: 0, z: 0 }, Math.PI / 2);
    const qy = createQuat();
    quatSetAxisAngle(qy, { x: 0, y: 1, z: 0 }, Math.PI / 2);
    const combined = createQuat();
    quatMultiply(combined, qx, qy);
    const out = createVec3();
    // b (yaw) first: -Z -> -X, then a (pitch about X) leaves -X unchanged.
    quatRotateVec(out, combined, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(-1);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(0);
    // Reverse order: pitch first -Z -> +Y, then yaw leaves +Y unchanged.
    const reversed = createQuat();
    quatMultiply(reversed, qy, qx);
    quatRotateVec(out, reversed, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(0);
    expect(out.y).toBeCloseTo(1);
    expect(out.z).toBeCloseTo(0);
  });

  it('conjugate is inverse for unit quats', () => {
    const q = createQuat();
    quatSetAxisAngle(q, { x: 0, y: 1, z: 0 }, 0.7);
    const inv = createQuat();
    quatConjugate(inv, q);
    const out = createVec3();
    quatRotateVec(out, q, { x: 1, y: 2, z: 3 });
    const back = createVec3();
    quatRotateVec(back, inv, out);
    expect(back.x).toBeCloseTo(1);
    expect(back.y).toBeCloseTo(2);
    expect(back.z).toBeCloseTo(3);
  });

  it('normalize and zero-norm failure', () => {
    const q = createQuat(0, 0, 0, 2);
    expect(quatNormalize(q, q)).toBe(true);
    expect(q).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    const zero = createQuat(0, 0, 0, 0);
    expect(quatNormalize(zero, zero)).toBe(false);
  });

  it('slerp halfway between identity and 180 deg yaw gives 90 deg yaw', () => {
    const a = createQuat();
    quatIdentity(a);
    const b = createQuat();
    quatSetAxisAngle(b, { x: 0, y: 1, z: 0 }, Math.PI);
    const out = createQuat();
    quatSlerp(out, a, b, 0.5);
    const v = createVec3(0, 0, -1);
    quatRotateVec(v, out, v);
    expect(v.x).toBeCloseTo(-1);
    expect(v.z).toBeCloseTo(0);
  });

  it('slerp endpoints and shortest path (negated target)', () => {
    const a = createQuat();
    quatSetAxisAngle(a, { x: 0, y: 1, z: 0 }, 0.4);
    const b = createQuat();
    quatSetAxisAngle(b, { x: 0, y: 1, z: 0 }, 1.2);
    const out = createQuat();
    quatSlerp(out, a, b, 0);
    expect(out).toEqual(a);
    quatSlerp(out, a, b, 1);
    expect(out).toEqual(b);
    // Negating b represents the same rotation; slerp must still take
    // the short way and land on b's rotation.
    const negated = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    quatSlerp(out, a, negated, 1);
    const v = createVec3(0, 0, -1);
    quatRotateVec(v, out, v);
    const expected = createVec3(0, 0, -1);
    quatRotateVec(expected, b, expected);
    expect(v).toEqual(expected);
  });

  it('quatFromUnitVectors rotates -Z onto +X and is identity for equal vectors', () => {
    const q = createQuat();
    quatFromUnitVectors(q, { x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 });
    const out = createVec3();
    quatRotateVec(out, q, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(1);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(0);
    quatFromUnitVectors(q, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 });
    expect(q).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('quatFromUnitVectors handles antiparallel vectors', () => {
    const q = createQuat();
    quatFromUnitVectors(q, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 });
    const out = createVec3();
    quatRotateVec(out, q, { x: 0, y: 0, z: -1 });
    expect(out.x).toBeCloseTo(0);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(1);
  });

  it('alias-safety for multiply and rotate', () => {
    const q = createQuat();
    quatSetAxisAngle(q, { x: 0, y: 1, z: 0 }, Math.PI / 2);
    const out = createQuat();
    quatMultiply(out, q, q);
    const v = createVec3(0, 0, -1);
    quatRotateVec(v, out, v);
    // 180 deg about Y: -Z -> +Z
    expect(v.x).toBeCloseTo(0);
    expect(v.z).toBeCloseTo(1);
  });
});
