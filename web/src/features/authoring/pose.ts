// Pose arithmetic for authoring: serialising matrices to pose specs, the gizmo's pivot frame, and
// the state-pose computation. Pure functions; matrices are column-major (contracts section 3).

import * as THREE from 'three';
import { DEG, fromTranslation, isIdentity, multiply, poseSpecToMatrix } from '@shared/math';
import type { BBox, Mat4, PoseSpec, Vec3 } from '@shared/types';

/** Rounds to 4 decimals; never returns -0. */
export function round4(v: number): number {
  const r = Math.round(v * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

/** True when the upper 3x3 of `m` is the identity within `eps` (no rotation, no scale). */
export function hasIdentityRotation(m: Mat4, eps = 1e-9): boolean {
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      if (Math.abs(m[c * 4 + r] - (r === c ? 1 : 0)) > eps) return false;
    }
  }
  return true;
}

/**
 * The pose spec written to the file: `{translate}` when the rotation is the identity within 1e-9,
 * otherwise `{matrix}`. Every number is rounded to 4 decimals.
 */
export function serializePose(m: Mat4): PoseSpec {
  if (hasIdentityRotation(m)) return { translate: [round4(m[12]), round4(m[13]), round4(m[14])] };
  return { matrix: m.map(round4) };
}

export function invert(m: Mat4): Mat4 {
  return new THREE.Matrix4().fromArray(m).invert().toArray();
}

/**
 * The state pose that puts a part at `target` on screen, given its placement: the state pose S with
 * S * placement = target (contracts section 8, with explode 0 and no step).
 */
export function statePoseFor(target: Mat4, placement: Mat4): Mat4 {
  return multiply(target, invert(placement));
}

/** Centre of a part's stored bounding box: the gizmo's pivot, so that rotations turn the part in place. */
export function bboxCenter(b: BBox): Vec3 {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

/**
 * A pose expressed for people: how far the pivot moved (`offset`, mm) and the rotation about the
 * pivot (`rotationDeg`, Euler XYZ in degrees). pose = T(offset) * T(pivot) * R * T(-pivot).
 */
export interface PivotPose {
  offset: Vec3;
  rotationDeg: Vec3;
}

const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();

export function toPivotPose(m: Mat4, pivot: Vec3): PivotPose {
  const mat = new THREE.Matrix4().fromArray(m);
  mat.decompose(tmpPos, tmpQuat, tmpScale);
  const moved = new THREE.Vector3(...pivot).applyMatrix4(mat);
  const e = new THREE.Euler().setFromQuaternion(tmpQuat, 'XYZ');
  return {
    offset: [moved.x - pivot[0], moved.y - pivot[1], moved.z - pivot[2]],
    rotationDeg: [e.x / DEG, e.y / DEG, e.z / DEG],
  };
}

export function fromPivotPose(p: PivotPose, pivot: Vec3): Mat4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotationDeg[0] * DEG, p.rotationDeg[1] * DEG, p.rotationDeg[2] * DEG, 'XYZ'));
  const r = new THREE.Matrix4().makeRotationFromQuaternion(q).toArray();
  const t: Vec3 = [p.offset[0] + pivot[0], p.offset[1] + pivot[1], p.offset[2] + pivot[2]];
  return multiply(fromTranslation(t), multiply(r, fromTranslation([-pivot[0], -pivot[1], -pivot[2]])));
}

/** The matrix of a pose spec, or the identity when there is none. */
export function specMatrix(spec: PoseSpec | undefined): Mat4 {
  return spec ? poseSpecToMatrix(spec) : new THREE.Matrix4().toArray();
}

export function isIdentityPose(m: Mat4): boolean {
  return isIdentity(m, 1e-9);
}

/** Rounds `delta` to a multiple of `increment` (0 or less: unchanged). A plain numeric step, not a snap to geometry. */
export function roundToIncrement(delta: number, increment: number): number {
  if (!(increment > 0)) return delta;
  return Math.round(delta / increment) * increment;
}
