import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Cameras, VIEW_DIRECTIONS, framePose } from './camera';
import { clipContentBox } from './clipRange';
import type { Projection } from '../contract/viewport';

const FALLBACK = new THREE.Box3(new THREE.Vector3(-125, -125, 0), new THREE.Vector3(125, 125, 40));

/** A 40 x 30 x 20 mm part at the origin and an empty overlay. */
function scene() {
  const parts = new THREE.Group();
  parts.add(new THREE.Mesh(new THREE.BoxGeometry(40, 30, 20).translate(20, 15, 10), new THREE.MeshBasicMaterial()));
  const overlay = new THREE.Group();
  const partsBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(40, 30, 20));
  return { parts, overlay, partsBox, target: partsBox.getCenter(new THREE.Vector3()) };
}

/** A drag plane like the transform gizmo's: 100,000 mm across. */
function hugePlane(): THREE.Mesh {
  return new THREE.Mesh(new THREE.PlaneGeometry(100_000, 100_000), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

/** Depth range [near, far] of the camera framing the parts, with the clip range fitted to `content`. */
function clipFor(content: THREE.Box3, partsBox: THREE.Box3, projection: Projection, view: keyof typeof VIEW_DIRECTIONS) {
  const cams = new Cameras();
  cams.projection = projection;
  cams.drawing = projection;
  cams.apply(framePose(partsBox, VIEW_DIRECTIONS[view], cams.aspect, projection));
  cams.updateClipRange(content.getBoundingSphere(new THREE.Sphere()));
  const cam = cams.current;
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
  const depthOf = (p: THREE.Vector3) => forward.dot(p.clone().sub(cam.position));
  const corners: THREE.Vector3[] = [];
  for (const x of [partsBox.min.x, partsBox.max.x])
    for (const y of [partsBox.min.y, partsBox.max.y]) for (const z of [partsBox.min.z, partsBox.max.z]) corners.push(new THREE.Vector3(x, y, z));
  return { near: cam.near, far: cam.far, depths: corners.map(depthOf), targetDepth: depthOf(cams.target) };
}

function expectInside(c: ReturnType<typeof clipFor>) {
  for (const d of [...c.depths, c.targetDepth]) {
    expect(d).toBeGreaterThan(c.near);
    expect(d).toBeLessThan(c.far);
  }
}

describe('clipContentBox', () => {
  it('ignores an invisible huge overlay object, also one hidden through an ancestor or by its material', () => {
    const { parts, overlay, partsBox, target } = scene();
    const hidden = hugePlane();
    hidden.visible = false;
    const parent = new THREE.Group();
    parent.visible = false;
    parent.add(hugePlane());
    const noDraw = new THREE.Mesh(new THREE.PlaneGeometry(100_000, 100_000), new THREE.MeshBasicMaterial({ visible: false }));
    overlay.add(hidden, parent, noDraw);
    const box = clipContentBox(parts, overlay, target, FALLBACK);
    expect(box.min.toArray()).toEqual(partsBox.min.toArray());
    expect(box.max.toArray()).toEqual(partsBox.max.toArray());
  });

  it('a visible huge overlay object (axis lines scaled to 1,000,000 mm) is cut at the reach; the parts stay inside the clip range', () => {
    const { parts, overlay, partsBox, target } = scene();
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0)]), new THREE.LineBasicMaterial());
    line.scale.setScalar(1_000_000);
    line.position.set(20, 15, 10);
    overlay.add(line, hugePlane());
    const box = clipContentBox(parts, overlay, target, FALLBACK);
    // Reach: max(40 mm part size, 100 mm) beyond the parts box on every side.
    expect(box.min.x).toBeCloseTo(-100, 6);
    expect(box.max.x).toBeCloseTo(140, 6);
    expect(box.containsBox(partsBox)).toBe(true);
    for (const projection of ['perspective', 'orthographic'] as const)
      for (const view of ['iso', 'top', 'front'] as const) expectInside(clipFor(box, partsBox, projection, view));
  });

  it('an overlay object far from the parts does not count; one near them does', () => {
    const { parts, overlay, partsBox, target } = scene();
    const far = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    far.position.set(5000, 0, 0);
    const near = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    near.position.set(0, -20, 0);
    overlay.add(far, near);
    const box = clipContentBox(parts, overlay, target, FALLBACK);
    expect(box.max.x).toBe(40);
    expect(box.min.y).toBe(-21);
    expectInside(clipFor(box, partsBox, 'perspective', 'iso'));
  });

  it('keeps the camera target inside, and stands in the fallback box when there are no parts', () => {
    const overlay = new THREE.Group();
    const box = clipContentBox(new THREE.Group(), overlay, new THREE.Vector3(0, 0, 300), FALLBACK);
    expect(box.min.toArray()).toEqual([-125, -125, 0]);
    expect(box.max.toArray()).toEqual([125, 125, 300]);
  });
});
