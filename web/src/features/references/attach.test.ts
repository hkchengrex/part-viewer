// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore } from '../../testing';
import { attachReferences, referenceObjectsBox } from './attach';
import { createReferencesStore } from './store';

function setup(fixture: 'fixture-two-boxes' | null = 'fixture-two-boxes') {
  const store = createTestStore({ fixture });
  const viewport = new FakeViewport({ store });
  viewport.domElement.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, toJSON: () => ({}) }) as DOMRect;
  const refs = createReferencesStore();
  const dispose = attachReferences({ viewport, store }, refs);
  return { store, viewport, refs, dispose };
}

const worldBox = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);

describe('references attach', () => {
  it('adds objects in a row in front of the model, outside the visible box', () => {
    const t = setup();
    const visible = t.viewport.getVisibleBox().clone();
    const midX = (visible.min.x + visible.max.x) / 2;
    t.refs.getState().toggle('card');
    t.refs.getState().toggle('coin');
    const card = worldBox(t.viewport.overlay.getObjectByName('pv-reference-card')!);
    const coin = worldBox(t.viewport.overlay.getObjectByName('pv-reference-coin')!);
    expect((card.min.x + card.max.x) / 2).toBeCloseTo(midX, 4);
    expect(card.max.y).toBeCloseTo(visible.min.y - 10, 4);
    expect(card.min.z).toBeCloseTo(0, 6);
    expect(coin.min.x).toBeCloseTo(card.max.x + 10, 4);
    expect(t.viewport.getVisibleBox().equals(visible)).toBe(true);
    expect(t.viewport.labels.map((l) => l.text)).toContain('Credit card');
    const all = referenceObjectsBox(t.viewport);
    expect(all.max.x).toBeCloseTo(coin.max.x, 6);
    t.refs.getState().toggle('card');
    expect(t.viewport.overlay.getObjectByName('pv-reference-card')).toBeUndefined();
    t.dispose();
    expect(t.viewport.overlay.children).toHaveLength(0);
    expect(t.viewport.labels.every((l) => l.disposed)).toBe(true);
  });

  it('places in front of the origin with no model', () => {
    const t = setup(null);
    t.refs.getState().toggle('battery');
    const b = worldBox(t.viewport.overlay.getObjectByName('pv-reference-battery')!);
    expect((b.min.x + b.max.x) / 2).toBeCloseTo(0, 4);
    expect(b.max.y).toBeCloseTo(-10, 4);
    t.dispose();
  });

  it('drags an object on the ground with orbit off, and restores orbit', () => {
    const t = setup();
    t.refs.getState().toggle('card');
    const card = t.viewport.overlay.getObjectByName('pv-reference-card')!;
    const start = card.position.clone();
    const at = t.viewport.project(new THREE.Vector3(start.x, start.y, 0.76));
    let reachedBubble = false;
    t.viewport.domElement.addEventListener('pointerdown', () => (reachedBubble = true));
    t.viewport.domElement.dispatchEvent(new MouseEvent('pointerdown', { clientX: at.x, clientY: at.y, button: 0, bubbles: true }));
    expect(reachedBubble).toBe(false);
    expect(t.viewport.orbitEnabled).toBe(false);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: at.x + 30, clientY: at.y }));
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: at.x + 30, clientY: at.y }));
    expect(t.viewport.orbitEnabled).toBe(true);
    expect(card.position.distanceTo(start)).toBeGreaterThan(1);
    expect(card.position.z).toBe(start.z);
    t.dispose();
  });

  it('does not claim presses while the measure tool is held', () => {
    const t = setup();
    t.refs.getState().toggle('card');
    t.store.getState().setTool('measure');
    const card = t.viewport.overlay.getObjectByName('pv-reference-card')!;
    const at = t.viewport.project(new THREE.Vector3(card.position.x, card.position.y, 0.76));
    t.viewport.domElement.dispatchEvent(new MouseEvent('pointerdown', { clientX: at.x, clientY: at.y, button: 0 }));
    expect(t.viewport.orbitEnabled).toBe(true);
    t.dispose();
  });
});
