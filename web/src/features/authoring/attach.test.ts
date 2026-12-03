import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { describe, expect, it } from 'vitest';
import { keepOutOfBounds } from './attach';

describe('keepOutOfBounds', () => {
  it('leaves the gizmo handles in the bounds but drops the huge drag plane and axis lines', () => {
    const camera = new THREE.PerspectiveCamera();
    const controls = new TransformControls(camera);
    const helper = controls.getHelper();
    const box = new THREE.Box3();

    helper.updateMatrixWorld(true);
    box.setFromObject(helper);
    expect(box.getSize(new THREE.Vector3()).length()).toBeGreaterThan(1e4);

    keepOutOfBounds(helper);
    helper.updateMatrixWorld(true);
    box.setFromObject(helper);
    expect(box.isEmpty()).toBe(false);
    expect(box.getSize(new THREE.Vector3()).length()).toBeLessThan(100);

    // The drag plane is still hit far from its origin (TransformControls drags by raycasting it).
    const plane = helper.children.find((c) => (c as unknown as { isTransformControlsPlane?: boolean }).isTransformControlsPlane);
    expect(plane).toBeDefined();
    plane!.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(new THREE.Vector3(500, 300, 50), new THREE.Vector3(0, 0, -1));
    raycaster.params.Line = { threshold: 0 };
    const hits: THREE.Intersection[] = [];
    plane!.raycast(raycaster, hits);
    expect(hits.length).toBe(1);
    helper.dispose();
  });
});
