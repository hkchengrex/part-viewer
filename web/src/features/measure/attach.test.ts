// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore } from '../../testing';
import type { PickResult } from '../../contract/viewport';
import { attachMeasure } from './attach';
import { MOVED_NOTICE, createMeasureStore } from './store';

const face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(40, 0, 0), new THREE.Vector3(40, 0, 10)];

function setup() {
  const store = createTestStore();
  const viewport = new FakeViewport({ store });
  const measure = createMeasureStore();
  const dispose = attachMeasure({ viewport, store }, measure);
  const hit = (point: THREE.Vector3): PickResult => ({ partId: 'Base', point, normal: new THREE.Vector3(0, -1, 0), face });
  const press = (x: number, y: number, upX = x, upY = y) => {
    viewport.domElement.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: y, button: 0 }));
    viewport.domElement.dispatchEvent(new MouseEvent('pointerup', { clientX: upX, clientY: upY, button: 0 }));
  };
  const marker = () => viewport.overlay.getObjectByName('pv-measure-marker')!;
  return { store, viewport, measure, dispose, hit, press, marker };
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('measure tool', () => {
  it('picks only while it holds the tool, and only on a click', () => {
    const t = setup();
    cleanup = t.dispose;
    const corner = t.viewport.project(new THREE.Vector3(0, 0, 0));
    t.viewport.setPickResult(t.hit(new THREE.Vector3(1, 0, 1)));
    t.press(corner.x + 3, corner.y);
    expect(t.measure.getState().pending).toHaveLength(0);

    t.store.getState().setTool('measure');
    // A drag (10 px) belongs to the camera.
    t.press(corner.x + 3, corner.y, corner.x + 13, corner.y);
    expect(t.measure.getState().pending).toHaveLength(0);
    // A click within 10 px of a corner of the hit triangle snaps to it.
    t.press(corner.x + 3, corner.y + 2);
    expect(t.measure.getState().pending.map((p) => p.point)).toEqual([[0, 0, 0]]);
    expect(t.marker().visible).toBe(true);
    expect(t.marker().userData.snapped).toBe(true);
    // Far from every corner: the surface point itself.
    t.viewport.setPickResult(t.hit(new THREE.Vector3(20, 0, 5)));
    const mid = t.viewport.project(new THREE.Vector3(20, 0, 5));
    t.press(mid.x, mid.y);
    expect(t.measure.getState().measurements.map((m) => m.value)).toEqual([Math.hypot(20, 5)]);
    expect(t.marker().userData.snapped).toBe(false);
    expect(t.viewport.callsTo('createLabel').map((a) => a[0])).toContain('20.6 mm');
  });

  it('a miss adds nothing', () => {
    const t = setup();
    cleanup = t.dispose;
    t.store.getState().setTool('measure');
    t.viewport.setPickResult(null);
    t.press(100, 100);
    expect(t.measure.getState().pending).toHaveLength(0);
  });

  it('cleans up when another tool takes over', () => {
    const t = setup();
    cleanup = t.dispose;
    t.store.getState().setTool('measure');
    t.viewport.setPickResult(t.hit(new THREE.Vector3(20, 0, 5)));
    const mid = t.viewport.project(new THREE.Vector3(20, 0, 5));
    t.press(mid.x, mid.y);
    expect(t.measure.getState().pending).toHaveLength(1);
    t.store.getState().setTool('authoring');
    expect(t.measure.getState().pending).toHaveLength(0);
    expect(t.marker().visible).toBe(false);
    t.press(mid.x, mid.y);
    t.press(mid.x, mid.y);
    expect(t.measure.getState().pending).toHaveLength(0);
    expect(t.measure.getState().measurements).toHaveLength(0);
  });

  it('clears measurements with a notice when the parts move, silently when the model changes', async () => {
    const t = setup();
    cleanup = t.dispose;
    t.store.getState().setTool('measure');
    t.viewport.setPickResult(t.hit(new THREE.Vector3(20, 0, 5)));
    const mid = t.viewport.project(new THREE.Vector3(20, 0, 5));
    t.press(mid.x, mid.y);
    t.press(mid.x, mid.y);
    expect(t.measure.getState().measurements).toHaveLength(1);
    // Hiding a part moves nothing.
    t.store.getState().setHidden('Lid', true);
    expect(t.measure.getState().measurements).toHaveLength(1);
    t.store.getState().setViewState({ explode: 0.5 });
    expect(t.measure.getState().measurements).toHaveLength(0);
    expect(t.measure.getState().notice).toBe(MOVED_NOTICE);
    expect(t.viewport.overlay.getObjectByName('pv-measurement-1')).toBeUndefined();

    t.press(mid.x, mid.y);
    t.press(mid.x, mid.y);
    expect(t.measure.getState().measurements).toHaveLength(1);
    await t.store.getState().openModel('fixture-extras');
    expect(t.measure.getState().measurements).toHaveLength(0);
    expect(t.measure.getState().notice).toBeNull();
  });

  it('dispose removes everything it added', () => {
    const t = setup();
    t.store.getState().setTool('measure');
    t.viewport.setPickResult(t.hit(new THREE.Vector3(20, 0, 5)));
    const mid = t.viewport.project(new THREE.Vector3(20, 0, 5));
    t.press(mid.x, mid.y);
    t.press(mid.x, mid.y);
    t.dispose();
    expect(t.viewport.overlay.children).toHaveLength(0);
    expect(t.viewport.labels.every((l) => l.disposed)).toBe(true);
  });
});
