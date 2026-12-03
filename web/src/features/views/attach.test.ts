// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore } from '../../testing';
import { attachViews, scaleBarText } from './attach';
import { createViewsStore } from './store';

function setup() {
  const store = createTestStore();
  const viewport = new FakeViewport({ store });
  // The fake's element has no layout in jsdom; give it the fake's canvas size.
  viewport.domElement.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, toJSON: () => ({}) }) as DOMRect;
  const views = createViewsStore();
  const dispose = attachViews({ viewport, store }, views);
  const bar = () => viewport.overlay.getObjectByName('pv-scale-bar')!;
  return { viewport, views, dispose, bar };
}

describe('scale bar', () => {
  it('is hidden in perspective and shown in orthographic with a round length', () => {
    const t = setup();
    t.viewport.renderFrame();
    expect(t.bar().visible).toBe(false);
    expect(t.views.getState().projection).toBe('perspective');
    t.viewport.setProjection('orthographic');
    t.viewport.renderFrame();
    expect(t.views.getState().projection).toBe('orthographic');
    expect(t.bar().visible).toBe(true);
    // The fake's orthographic camera spans 200 mm over 700 px.
    const mmpp = t.viewport.mmPerPixel()!;
    expect(mmpp).toBeCloseTo(200 / 700, 12);
    expect(t.bar().userData.lengthMm).toBe(20);
    const start = new THREE.Vector3().fromArray(t.bar().userData.start as number[]);
    const end = new THREE.Vector3().fromArray(t.bar().userData.end as number[]);
    const a = t.viewport.project(start);
    const b = t.viewport.project(end);
    expect(Math.hypot(b.x - a.x, b.y - a.y) * mmpp).toBeCloseTo(20, 6);
    expect(a.x).toBeCloseTo(24, 6);
    expect(a.y).toBeCloseTo(700 - 24, 6);
    const label = t.viewport.labels[0];
    expect(label.text).toBe('20 mm');
    expect(label.visible).toBe(true);
    t.dispose();
    expect(label.disposed).toBe(true);
    expect(t.viewport.overlay.getObjectByName('pv-scale-bar')).toBeUndefined();
  });

  it('changes its label only when the text changes, so idle frames request nothing', () => {
    const t = setup();
    t.viewport.setProjection('orthographic');
    t.viewport.renderFrame();
    const requests = t.viewport.renderRequests;
    t.viewport.renderFrame();
    t.viewport.renderFrame();
    expect(t.viewport.renderRequests).toBe(requests);
    t.dispose();
  });

  it('labels short bars with enough decimals', () => {
    expect(scaleBarText(10)).toBe('10 mm');
    expect(scaleBarText(0.5)).toBe('0.5 mm');
    expect(scaleBarText(0.02)).toBe('0.02 mm');
  });
});
