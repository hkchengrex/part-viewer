import { describe, expect, it } from 'vitest';
import {
  DEG,
  compose,
  decompose,
  fromAxisAngle,
  fromQuat,
  fromTranslation,
  identity,
  interpolatePose,
  invertRigid,
  isIdentity,
  matricesClose,
  multiply,
  multiplyAll,
  normalize,
  poseSpecToMatrix,
  quatFromAxisAngle,
  slerp,
  transformDirection,
  transformPoint,
} from './math';
import type { Mat4, Vec3 } from './types';

function expectVec(a: Vec3, b: Vec3) {
  for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 9);
}

describe('matrices are column-major', () => {
  it('identity and translation layout match THREE.Matrix4.fromArray', () => {
    expect(identity()).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(fromTranslation([1, 2, 3])).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]);
    expect(isIdentity(identity())).toBe(true);
  });

  it('multiply applies the right factor first', () => {
    const t = fromTranslation([10, 0, 0]);
    const r = fromAxisAngle([0, 0, 1], 90 * DEG);
    // T * R: rotate (1,0,0) to (0,1,0), then translate to (10,1,0)
    expectVec(transformPoint(multiply(t, r), [1, 0, 0]), [10, 1, 0]);
    // R * T: translate to (11,0,0), then rotate to (0,11,0)
    expectVec(transformPoint(multiply(r, t), [1, 0, 0]), [0, 11, 0]);
    expect(matricesClose(multiplyAll(t, r), multiply(t, r))).toBe(true);
  });

  it('rotation about a point keeps the point fixed', () => {
    const m = fromAxisAngle([0, 0, 1], 90 * DEG, [5, 5, 0]);
    expectVec(transformPoint(m, [5, 5, 0]), [5, 5, 0]);
    expectVec(transformPoint(m, [6, 5, 0]), [5, 6, 0]);
    expectVec(transformDirection(m, [1, 0, 0]), [0, 1, 0]);
  });

  it('a zero-length axis gives no rotation; normalize of zero is zero', () => {
    expect(isIdentity(fromAxisAngle([0, 0, 0], 1))).toBe(true);
    expect(normalize([0, 0, 0])).toEqual([0, 0, 0]);
    expectVec(normalize([0, 3, 4]), [0, 0.6, 0.8]);
  });

  it('invertRigid inverts a rigid transform', () => {
    const m = multiply(fromTranslation([3, -2, 7]), fromAxisAngle([1, 2, 3], 37 * DEG, [1, 1, 1]));
    expect(matricesClose(multiply(m, invertRigid(m)), identity(), 1e-12)).toBe(true);
    expect(matricesClose(multiply(invertRigid(m), m), identity(), 1e-12)).toBe(true);
  });

  it('compose and decompose round-trip, including scale', () => {
    const q = quatFromAxisAngle([1, 1, 0], 60 * DEG);
    const m = compose([1, 2, 3], q, [2, 3, 4]);
    const d = decompose(m);
    expectVec(d.translation, [1, 2, 3]);
    expectVec(d.scale, [2, 3, 4]);
    for (let i = 0; i < 4; i++) expect(d.rotation[i]).toBeCloseTo(q[i], 9);
    expect(matricesClose(compose(d.translation, d.rotation, d.scale), m, 1e-9)).toBe(true);
    expect(matricesClose(fromQuat(q), compose([0, 0, 0], q), 1e-12)).toBe(true);
  });

  it('slerp halves the angle and takes the short arc', () => {
    const a = quatFromAxisAngle([0, 0, 1], 0);
    const b = quatFromAxisAngle([0, 0, 1], 90 * DEG);
    const h = slerp(a, b, 0.5);
    const e = quatFromAxisAngle([0, 0, 1], 45 * DEG);
    for (let i = 0; i < 4; i++) expect(h[i]).toBeCloseTo(e[i], 9);
    const neg = [-b[0], -b[1], -b[2], -b[3]] as typeof b;
    const h2 = slerp(a, neg, 0.5);
    expect(Math.abs(h2[2])).toBeCloseTo(Math.abs(e[2]), 9);
  });

  it('interpolatePose: position linear, rotation slerp, endpoints exact', () => {
    const a: Mat4 = fromTranslation([0, 0, 0]);
    const b: Mat4 = multiply(fromTranslation([10, 0, 0]), fromAxisAngle([0, 0, 1], 90 * DEG));
    const mid = interpolatePose(a, b, 0.5);
    expect(mid[12]).toBeCloseTo(5, 9);
    expectVec(transformDirection(mid, [1, 0, 0]), [Math.SQRT1_2, Math.SQRT1_2, 0]);
    expect(interpolatePose(a, b, 0)).toEqual(a);
    expect(interpolatePose(a, b, 1)).toEqual(b);
  });

  it('poseSpecToMatrix: translate, rotate then translate, matrix', () => {
    expect(poseSpecToMatrix({ translate: [1, 2, 3] })).toEqual(fromTranslation([1, 2, 3]));
    const m = poseSpecToMatrix({ rotate: { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 90 }, translate: [10, 0, 0] });
    expectVec(transformPoint(m, [1, 0, 0]), [10, 1, 0]);
    const raw = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 1, 1, 1];
    const fromSpec = poseSpecToMatrix({ matrix: raw });
    expect(fromSpec).toEqual(raw);
    expect(fromSpec).not.toBe(raw);
  });
});
