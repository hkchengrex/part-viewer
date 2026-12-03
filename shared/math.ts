// Column-major 4x4 matrices and quaternions, without Three.js.
// Element (row r, column c) of a matrix m is m[c * 4 + r]; the translation is m[12], m[13], m[14].

import type { Mat4, PoseSpec, Vec3 } from './types';

/** Quaternion [x, y, z, w]. */
export type Quat = [number, number, number, number];

export const DEG = Math.PI / 180;

export function identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function isIdentity(m: Mat4, eps = 1e-12): boolean {
  const id = identity();
  for (let i = 0; i < 16; i++) if (Math.abs(m[i] - id[i]) > eps) return false;
  return true;
}

/** a * b: applies b first, then a. */
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** Product of several matrices, left to right: multiplyAll(a, b, c) = a * b * c. */
export function multiplyAll(...ms: Mat4[]): Mat4 {
  return ms.reduce((acc, m) => multiply(acc, m), identity());
}

/** Inverse of a rigid transform (rotation and translation only). */
export function invertRigid(m: Mat4): Mat4 {
  // R^T and -R^T t
  const out = identity();
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[c * 4 + r] = m[r * 4 + c];
  const tx = m[12], ty = m[13], tz = m[14];
  out[12] = -(out[0] * tx + out[4] * ty + out[8] * tz);
  out[13] = -(out[1] * tx + out[5] * ty + out[9] * tz);
  out[14] = -(out[2] * tx + out[6] * ty + out[10] * tz);
  return out;
}

export function fromTranslation(t: Vec3): Mat4 {
  const m = identity();
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  return m;
}

export function getTranslation(m: Mat4): Vec3 {
  return [m[12], m[13], m[14]];
}

export function vecLength(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/** Unit vector, or [0, 0, 0] for a zero-length (or non-finite) input. */
export function normalize(v: Vec3): Vec3 {
  const l = vecLength(v);
  if (!(l > 0) || !Number.isFinite(l)) return [0, 0, 0];
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function scaleVec(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

export function addVec(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

export function transformDirection(m: Mat4, d: Vec3): Vec3 {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}

/** Quaternion for a rotation of `angleRad` about `axis`; identity for a zero-length axis. */
export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const n = normalize(axis);
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return [0, 0, 0, 1];
  const s = Math.sin(angleRad / 2);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angleRad / 2)];
}

/** Rotation matrix for a quaternion (normalised first). */
export function fromQuat(q: Quat): Mat4 {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const x = q[0] / l, y = q[1] / l, z = q[2] / l, w = q[3] / l;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1,
  ];
}

/** Rotation of `angleRad` about the line through `origin` along `axis`. */
export function fromAxisAngle(axis: Vec3, angleRad: number, origin: Vec3 = [0, 0, 0]): Mat4 {
  const r = fromQuat(quatFromAxisAngle(axis, angleRad));
  if (origin[0] === 0 && origin[1] === 0 && origin[2] === 0) return r;
  // T(origin) * R * T(-origin)
  return multiply(fromTranslation(origin), multiply(r, fromTranslation([-origin[0], -origin[1], -origin[2]])));
}

/** Matrix from translation, rotation and (optional) scale: T * R * S. */
export function compose(translation: Vec3, rotation: Quat, scale: Vec3 = [1, 1, 1]): Mat4 {
  const m = fromQuat(rotation);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] *= scale[c];
  m[12] = translation[0];
  m[13] = translation[1];
  m[14] = translation[2];
  return m;
}

/** Quaternion of a pure rotation matrix (upper 3x3 orthonormal). */
export function quatFromRotationMatrix(m: Mat4): Quat {
  const m11 = m[0], m12 = m[4], m13 = m[8];
  const m21 = m[1], m22 = m[5], m23 = m[9];
  const m31 = m[2], m32 = m[6], m33 = m[10];
  const trace = m11 + m22 + m33;
  let q: Quat;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** Splits an affine matrix (no shear) into translation, rotation and scale. */
export function decompose(m: Mat4): { translation: Vec3; rotation: Quat; scale: Vec3 } {
  let sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]);
  const sz = Math.hypot(m[8], m[9], m[10]);
  // A negative determinant means a mirror; carry it in the x scale.
  const det =
    m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det < 0) sx = -sx;
  const r = identity();
  const inv = [sx === 0 ? 0 : 1 / sx, sy === 0 ? 0 : 1 / sy, sz === 0 ? 0 : 1 / sz];
  for (let c = 0; c < 3; c++) for (let row = 0; row < 3; row++) r[c * 4 + row] = m[c * 4 + row] * inv[c];
  return { translation: [m[12], m[13], m[14]], rotation: quatFromRotationMatrix(r), scale: [sx, sy, sz] };
}

/** Spherical linear interpolation along the shorter arc. */
export function slerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let k0: number, k1: number;
  if (cos > 0.9999995) {
    k0 = 1 - t;
    k1 = t;
  } else {
    const theta = Math.acos(Math.min(1, cos));
    const sin = Math.sin(theta);
    k0 = Math.sin((1 - t) * theta) / sin;
    k1 = Math.sin(t * theta) / sin;
  }
  const q: Quat = [a[0] * k0 + bx * k1, a[1] * k0 + by * k1, a[2] * k0 + bz * k1, a[3] * k0 + bw * k1];
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/**
 * Interpolates two poses: translation (and scale) linearly, rotation by quaternion slerp.
 * t = 0 gives `a`, t = 1 gives `b`.
 */
export function interpolatePose(a: Mat4, b: Mat4, t: number): Mat4 {
  if (t <= 0) return a.slice();
  if (t >= 1) return b.slice();
  const da = decompose(a);
  const db = decompose(b);
  return compose(lerpVec(da.translation, db.translation, t), slerp(da.rotation, db.rotation, t), lerpVec(da.scale, db.scale, t));
}

/** The matrix of a pose spec: `{translate}`, `{rotate, translate?}` (rotate, then translate) or `{matrix}`. */
export function poseSpecToMatrix(spec: PoseSpec): Mat4 {
  if ('matrix' in spec) return spec.matrix.slice();
  if ('rotate' in spec) {
    const { axis, origin, angle_deg } = spec.rotate;
    const r = fromAxisAngle(axis, angle_deg * DEG, origin);
    return spec.translate ? multiply(fromTranslation(spec.translate), r) : r;
  }
  return fromTranslation(spec.translate);
}

/** True when all 16 entries of a and b differ by at most eps. */
export function matricesClose(a: Mat4, b: Mat4, eps = 1e-9): boolean {
  for (let i = 0; i < 16; i++) if (!(Math.abs(a[i] - b[i]) <= eps)) return false;
  return true;
}
