import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Cameras, FIT_MARGIN, VIEW_DIRECTIONS, framePose, interpolatePose, orientationFor } from './camera';

const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(63.6, 12, 88));

/** The largest absolute NDC coordinate of the box corners. */
function extentNdc(camera: THREE.Camera): number {
  camera.updateMatrixWorld();
  let m = 0;
  for (let i = 0; i < 8; i++) {
    const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
    m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
  }
  return m;
}

describe('camera framing', () => {
  for (const projection of ['perspective', 'orthographic'] as const) {
    for (const view of ['iso', 'front', 'top', 'right'] as const) {
      it(`${projection} ${view}: the box fills the view up to the 15 % margin`, () => {
        const cams = new Cameras();
        cams.setAspect(16 / 9);
        cams.projection = projection;
        cams.drawing = projection;
        cams.apply(framePose(box, VIEW_DIRECTIONS[view], cams.aspect, projection));
        const e = extentNdc(cams.current);
        expect(e).toBeLessThanOrEqual(1 / FIT_MARGIN + 1e-6);
        expect(e).toBeGreaterThan(1 / FIT_MARGIN - 0.02);
      });
    }
  }

  it('the orientation looks from the direction toward the target with Z up', () => {
    const q = orientationFor(VIEW_DIRECTIONS.front);
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    expect(look.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(q).z).toBeCloseTo(1);
    // Straight down still has a defined roll.
    const down = orientationFor(new THREE.Vector3(0, 0, 1));
    expect(Number.isFinite(down.x + down.y + down.z + down.w)).toBe(true);
  });

  it('a pose keeps its visible size across projections', () => {
    const cams = new Cameras();
    cams.setAspect(1.5);
    const pose = framePose(box, VIEW_DIRECTIONS.front, cams.aspect, 'perspective');
    cams.target.copy(pose.target);
    cams.applyPerspective(pose);
    cams.applyOrthographic(pose);
    cams.projection = 'orthographic';
    const mm = cams.mmPerPixel(600)!;
    expect(mm * 600).toBeCloseTo(pose.halfHeight * 2, 6);
    cams.drawing = 'perspective';
    expect(cams.getPose().halfHeight).toBeCloseTo(pose.halfHeight, 6);
  });

  it('interpolation ends exactly at both poses', () => {
    const a = framePose(box, VIEW_DIRECTIONS.iso, 1, 'perspective');
    const b = framePose(box.clone().expandByScalar(40), VIEW_DIRECTIONS.top, 1, 'perspective');
    const end = interpolatePose(a, b, 1);
    expect(end.halfHeight).toBeCloseTo(b.halfHeight, 9);
    expect(end.quaternion.angleTo(b.quaternion)).toBeLessThan(1e-6);
    expect(interpolatePose(a, b, 0).target.distanceTo(a.target)).toBeLessThan(1e-9);
  });
});
