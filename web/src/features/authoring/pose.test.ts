import { describe, expect, it } from 'vitest';
import { DEG, fromAxisAngle, fromTranslation, matricesClose, multiply, poseSpecToMatrix } from '@shared/math';
import type { Mat4 } from '@shared/types';
import { fromPivotPose, hasIdentityRotation, round4, roundToIncrement, serializePose, statePoseFor, toPivotPose } from './pose';

describe('serializePose', () => {
  it('writes a translation when the rotation is the identity, rounded to 4 decimals', () => {
    expect(serializePose(fromTranslation([1.234567, -0.00001, 5]))).toEqual({ translate: [1.2346, 0, 5] });
    // Rotation off by less than 1e-9 still counts as none.
    const m = fromTranslation([0, 0, 2]);
    m[1] = 5e-10;
    expect(serializePose(m)).toEqual({ translate: [0, 0, 2] });
  });

  it('writes a matrix when there is a rotation, every number rounded to 4 decimals', () => {
    const m = multiply(fromTranslation([10, 0, 0]), fromAxisAngle([1, 0, 0], 30 * DEG));
    const spec = serializePose(m);
    expect('matrix' in spec).toBe(true);
    const out = (spec as { matrix: number[] }).matrix;
    expect(out.length).toBe(16);
    expect(out[5]).toBe(0.866);
    expect(out[6]).toBe(0.5);
    expect(out[12]).toBe(10);
    for (const v of out) expect(Math.round(v * 1e4) / 1e4).toBe(v);
    expect(out.some((v) => Object.is(v, -0))).toBe(false);
  });

  it('round trips through poseSpecToMatrix within the rounding', () => {
    const cases: Mat4[] = [
      fromTranslation([3, -4.5, 12.25]),
      multiply(fromTranslation([1, 2, 3]), fromAxisAngle([0, 0, 1], 45 * DEG)),
      fromAxisAngle([1, 1, 0], 17 * DEG, [20, 15, 12.5]),
    ];
    for (const m of cases) {
      const back = poseSpecToMatrix(serializePose(m));
      expect(matricesClose(back, m, 5e-5)).toBe(true);
      expect(serializePose(back)).toEqual(serializePose(m));
    }
  });

  it('round4 never returns -0', () => {
    expect(Object.is(round4(-0.00001), 0)).toBe(true);
    expect(round4(2.71828)).toBe(2.7183);
  });

  it('hasIdentityRotation looks at the 3x3 only', () => {
    expect(hasIdentityRotation(fromTranslation([5, 5, 5]))).toBe(true);
    expect(hasIdentityRotation(fromAxisAngle([0, 0, 1], 1e-3))).toBe(false);
  });
});

describe('statePoseFor', () => {
  it('statePose * placement equals the target pose', () => {
    const placements: Mat4[] = [
      fromTranslation([0, 0, 0]),
      fromTranslation([30, 0, 0]),
      multiply(fromTranslation([5, 6, 7]), fromAxisAngle([0, 1, 0], 20 * DEG)),
    ];
    const targets: Mat4[] = [
      fromTranslation([0, 40, 0]),
      fromAxisAngle([1, 0, 0], 30 * DEG, [20, 15, 12.5]),
      multiply(fromTranslation([1, 2, 3]), fromAxisAngle([1, 2, 3], 70 * DEG)),
    ];
    for (const p of placements) {
      for (const t of targets) {
        const s = statePoseFor(t, p);
        expect(matricesClose(multiply(s, p), t, 1e-9)).toBe(true);
      }
    }
  });
});

describe('pivot poses', () => {
  const pivot: [number, number, number] = [20, 15, 12.5];

  it('identity is zero offset and zero rotation', () => {
    const p = toPivotPose(fromTranslation([0, 0, 0]), pivot);
    expect(p.offset.map(round4)).toEqual([0, 0, 0]);
    expect(p.rotationDeg.map(round4)).toEqual([0, 0, 0]);
  });

  it('a translation is the offset; a rotation turns about the pivot', () => {
    expect(toPivotPose(fromTranslation([1, 2, 3]), pivot).offset.map(round4)).toEqual([1, 2, 3]);
    const m = fromPivotPose({ offset: [0, 0, 0], rotationDeg: [30, 0, 0] }, pivot);
    expect(matricesClose(m, fromAxisAngle([1, 0, 0], 30 * DEG, pivot), 1e-9)).toBe(true);
  });

  it('round trips', () => {
    const p = { offset: [4, -5, 6] as [number, number, number], rotationDeg: [10, 20, 30] as [number, number, number] };
    const back = toPivotPose(fromPivotPose(p, pivot), pivot);
    expect(back.offset.map((v) => round4(v))).toEqual(p.offset);
    expect(back.rotationDeg.map((v) => round4(v))).toEqual(p.rotationDeg);
  });
});

describe('roundToIncrement', () => {
  it('rounds a drag offset to a plain numeric step; 0 is off', () => {
    expect(roundToIncrement(7.3, 1)).toBe(7);
    expect(roundToIncrement(7.3, 5)).toBe(5);
    expect(roundToIncrement(7.3, 0.5)).toBe(7.5);
    expect(roundToIncrement(7.3, 0)).toBe(7.3);
  });
});
