// Cameras of the viewport: perspective and orthographic, Z up. A camera pose is a target, an
// orientation and the visible half height at the target; the same pose looks the same in both
// projections, which is what keeps the framing when the projection changes.

import * as THREE from 'three';
import type { Projection, StandardView } from '../contract/viewport';

/** Fit margin: the framed box takes up to 1 / 1.15 of the view in its tighter direction. */
export const FIT_MARGIN = 1.15;
export const FOV_DEG = 40;
/** Field of view a projection change passes through on the perspective side (a dolly zoom). */
export const FLAT_FOV_DEG = 1.5;
export const Z_UP = new THREE.Vector3(0, 0, 1);

/** Direction from the target to the camera for each standard view (Z up; top and bottom keep +X to the right on screen). */
export const VIEW_DIRECTIONS: Record<StandardView, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1, 1).normalize(),
  front: new THREE.Vector3(0, -1, 0),
  back: new THREE.Vector3(0, 1, 0),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, -1e-4, 1).normalize(),
  bottom: new THREE.Vector3(0, -1e-4, -1).normalize(),
};

export interface CameraPose {
  target: THREE.Vector3;
  /** Camera orientation (looks along its local -Z). */
  quaternion: THREE.Quaternion;
  /** Half the visible height at the target, in millimetres. */
  halfHeight: number;
}

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _origin = new THREE.Vector3();

/** The orientation of a camera looking from `direction` (target to camera) toward the target, Z up. */
export function orientationFor(direction: THREE.Vector3): THREE.Quaternion {
  const dir = direction.clone();
  if (dir.lengthSq() < 1e-12) dir.copy(VIEW_DIRECTIONS.iso);
  dir.normalize();
  // Straight up or down has no defined roll with Z up: lean it a hair toward -Y, as the top view does.
  if (Math.abs(dir.z) > 1 - 1e-9) dir.set(0, -1e-4, dir.z).normalize();
  _m.lookAt(dir, _origin, Z_UP);
  return new THREE.Quaternion().setFromRotationMatrix(_m);
}

/** Distance from the target for a perspective camera showing `halfHeight` at the target. */
export function distanceFor(halfHeight: number, fovDeg: number): number {
  return halfHeight / Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
}

/**
 * The pose that frames `box` from `direction` with the fit margin, for a viewport of `aspect`.
 * Perspective frames every corner of the box; orthographic frames its projected extent.
 */
export function framePose(box: THREE.Box3, direction: THREE.Vector3, aspect: number, projection: Projection, fovDeg = FOV_DEG): CameraPose {
  const quaternion = orientationFor(direction);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);
  const target = box.getCenter(new THREE.Vector3());
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  const tanH = tanV * a;
  let maxX = 0;
  let maxY = 0;
  let dist = 0;
  for (let i = 0; i < 8; i++) {
    _v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target);
    const x = Math.abs(_v.dot(right)) * FIT_MARGIN;
    const y = Math.abs(_v.dot(up)) * FIT_MARGIN;
    const z = _v.dot(back);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    dist = Math.max(dist, z + x / tanH, z + y / tanV);
  }
  const minHalf = 1;
  const halfHeight = projection === 'orthographic' ? Math.max(maxY, maxX / a, minHalf) : Math.max(dist * tanV, minHalf);
  return { target, quaternion, halfHeight };
}

/** Linear target, slerped orientation, half height interpolated in log space (a steady zoom). */
export function interpolatePose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  return {
    target: a.target.clone().lerp(b.target, t),
    quaternion: a.quaternion.clone().slerp(b.quaternion, t),
    halfHeight: Math.exp(THREE.MathUtils.lerp(Math.log(a.halfHeight), Math.log(b.halfHeight), t)),
  };
}

export class Cameras {
  readonly perspective = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 10000);
  readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
  /** The projection asked for; during a projection change the drawing camera catches up at the end. */
  projection: Projection = 'perspective';
  /** The camera that draws. */
  drawing: 'perspective' | 'orthographic' = 'perspective';
  readonly target = new THREE.Vector3();
  aspect = 1;

  constructor() {
    this.perspective.up.copy(Z_UP);
    this.orthographic.up.copy(Z_UP);
  }

  get current(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.drawing === 'perspective' ? this.perspective : this.orthographic;
  }

  setAspect(aspect: number): void {
    this.aspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
    this.perspective.aspect = this.aspect;
    this.perspective.updateProjectionMatrix();
    const o = this.orthographic;
    const half = o.top;
    o.left = -half * this.aspect;
    o.right = half * this.aspect;
    o.updateProjectionMatrix();
  }

  /** The pose of the drawing camera. */
  getPose(): CameraPose {
    const cam = this.current;
    let halfHeight: number;
    if (cam === this.perspective) {
      const dist = cam.position.distanceTo(this.target);
      halfHeight = dist * Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
    } else {
      halfHeight = this.orthographic.top / this.orthographic.zoom;
    }
    return { target: this.target.clone(), quaternion: cam.quaternion.clone(), halfHeight: Math.max(halfHeight, 1e-6) };
  }

  /** Puts the perspective camera in `pose` with a field of view of `fovDeg`. */
  applyPerspective(pose: CameraPose, fovDeg = FOV_DEG): void {
    const p = this.perspective;
    p.fov = fovDeg;
    p.quaternion.copy(pose.quaternion);
    const back = _v.set(0, 0, 1).applyQuaternion(pose.quaternion);
    p.position.copy(pose.target).addScaledVector(back, distanceFor(pose.halfHeight, fovDeg));
    p.updateProjectionMatrix();
    p.updateMatrixWorld();
  }

  /** Puts the orthographic camera in `pose`, zoom 1. Its position sits where the perspective camera would. */
  applyOrthographic(pose: CameraPose): void {
    const o = this.orthographic;
    o.zoom = 1;
    o.top = pose.halfHeight;
    o.bottom = -pose.halfHeight;
    o.left = -pose.halfHeight * this.aspect;
    o.right = pose.halfHeight * this.aspect;
    o.quaternion.copy(pose.quaternion);
    const back = _v.set(0, 0, 1).applyQuaternion(pose.quaternion);
    o.position.copy(pose.target).addScaledVector(back, distanceFor(pose.halfHeight, FOV_DEG));
    o.updateProjectionMatrix();
    o.updateMatrixWorld();
  }

  /** Puts the drawing camera in `pose`. */
  apply(pose: CameraPose): void {
    this.target.copy(pose.target);
    if (this.drawing === 'perspective') this.applyPerspective(pose);
    else this.applyOrthographic(pose);
  }

  /**
   * Near and far planes that keep everything within `sphere` (the parts and the overlay) in view:
   * nothing is cut by the near or far plane wherever the camera is.
   */
  updateClipRange(sphere: THREE.Sphere): void {
    const cam = this.current;
    const forward = _v.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const r = Math.max(sphere.radius, 1);
    const depth = forward.dot(sphere.center.clone().sub(cam.position));
    const far = Math.max(depth + r, 1) * 1.05 + 1;
    if (cam === this.perspective) {
      cam.near = Math.max((depth - r) * 0.95, far * 2e-5, 1e-3);
      cam.far = far;
    } else {
      cam.near = depth - r * 1.05 - 1;
      cam.far = far;
    }
    cam.updateProjectionMatrix();
  }

  /** Millimetres per CSS pixel at the target, orthographic only (the projection asked for). */
  mmPerPixel(heightPx: number): number | null {
    if (this.projection !== 'orthographic' || heightPx <= 0) return null;
    const o = this.orthographic;
    return (o.top - o.bottom) / o.zoom / heightPx;
  }
}
