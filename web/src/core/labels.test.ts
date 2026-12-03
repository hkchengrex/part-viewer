// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LabelLayer, labelLayout, registerLabelLayout } from './labels';

function setup() {
  const layer = new LabelLayer();
  document.body.appendChild(layer.domElement);
  layer.setSize(400, 300);
  const camera = new THREE.OrthographicCamera(-200, 200, 150, -150, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld();
  layer.cameraSource = () => camera;
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  scene.add(parent);
  return { layer, camera, scene, parent };
}

describe('LabelLayer layout', () => {
  it('reports drawn rectangles, and whether they changed since the last frame', () => {
    const { layer, camera, scene, parent } = setup();
    const a = layer.create(parent, 'Credit card', () => {});
    const b = layer.create(parent, '100', () => {});
    a.position.set(-100, 0, 0);
    b.position.set(100, 50, 0);
    expect(layer.render(scene, camera)).toBe(true);
    expect(layer.layout.drawn().map((r) => r.label)).toEqual([a, b]);
    const rb = layer.layout.drawn()[1];
    // Centred on the projected anchor: (100, 50) is 300 px from the left and 100 px from the top.
    expect(rb.x + rb.width / 2).toBeCloseTo(300, 0);
    expect(rb.y + rb.height / 2).toBeCloseTo(100, 0);
    // Nothing moved: no change, so the viewport asks for no further frame.
    expect(layer.render(scene, camera)).toBe(false);
    expect(layer.render(scene, camera)).toBe(false);
    b.position.x = 50;
    expect(layer.render(scene, camera)).toBe(true);
    b.setVisible(false);
    expect(layer.render(scene, camera)).toBe(true);
    expect(layer.layout.drawn().map((r) => r.label)).toEqual([a]);
    expect(layer.render(scene, camera)).toBe(false);
    layer.dispose();
  });

  it('rectNow places a label with the current camera, hidden or not, and uses the estimate until measured', () => {
    const { layer, parent } = setup();
    const c = layer.create(parent, '200', () => {});
    c.position.set(0, 0, 0);
    c.setVisible(false);
    const r = layer.layout.rectNow(c, { w: 40, h: 22 })!;
    expect(r).toMatchObject({ label: c, x: 180, y: 139, width: 40, height: 22 });
    c.dispose();
    expect(layer.layout.rectNow(c, { w: 40, h: 22 })).toBeNull();
    layer.dispose();
  });

  it('is reached through the viewport it was registered for', () => {
    const { layer } = setup();
    const vp = {};
    registerLabelLayout(vp, layer.layout);
    expect(labelLayout(vp)).toBe(layer.layout);
    expect(labelLayout({})).toBeUndefined();
    layer.dispose();
  });
});
