// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore, renderWithFeatureContext } from '../../testing';
import { attachSection, outlineCorners, sectionPlane } from './attach';
import { SectionButton } from './components';
import { createSectionStore, sectionStore } from './store';

describe('sectionPlane', () => {
  it('keeps the - side, or the + side when flipped', () => {
    const keep = sectionPlane('x', 20, false);
    expect(keep.distanceToPoint(new THREE.Vector3(10, 0, 0))).toBeGreaterThan(0);
    expect(keep.distanceToPoint(new THREE.Vector3(30, 0, 0))).toBeLessThan(0);
    const flipped = sectionPlane('x', 20, true);
    expect(flipped.distanceToPoint(new THREE.Vector3(10, 0, 0))).toBeLessThan(0);
    expect(flipped.distanceToPoint(new THREE.Vector3(30, 0, 0))).toBeGreaterThan(0);
    expect(sectionPlane('z', 5, false).distanceToPoint(new THREE.Vector3(0, 0, 5))).toBe(0);
  });

  it('outlines the plane around the box', () => {
    const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(40, 30, 15));
    const corners = outlineCorners('x', 20, box);
    expect(corners.every((c) => c.x === 20)).toBe(true);
    const ys = corners.map((c) => c.y);
    expect(Math.min(...ys)).toBeLessThan(0);
    expect(Math.max(...ys)).toBeGreaterThan(30);
  });
});

describe('section attach', () => {
  it('sets one clipping plane, follows the model, and clears on off', () => {
    const store = createTestStore();
    const viewport = new FakeViewport({ store });
    const section = createSectionStore();
    const dispose = attachSection({ viewport, store }, section);
    expect(section.getState().range).toEqual({ min: 0, max: 40 });
    section.getState().setEnabled(true);
    expect(section.getState().position).toBe(20);
    expect(viewport.clipping).toHaveLength(1);
    expect(viewport.clipping[0].normal.toArray()).toEqual([-1, 0, 0]);
    expect(viewport.clipping[0].constant).toBe(20);
    expect(viewport.overlay.getObjectByName('pv-section-outline')).toBeDefined();
    expect(store.getState().tool).toBeNull();

    section.getState().setPosition(500);
    expect(section.getState().position).toBe(40);
    section.getState().setAxis('z');
    expect(section.getState().range).toEqual({ min: 0, max: 15 });
    expect(section.getState().position).toBe(7.5);
    expect(viewport.clipping[0].normal.toArray()).toEqual([0, 0, -1]);
    section.getState().setPosition(14);
    store.getState().setHidden('Lid', true);
    expect(section.getState().range).toEqual({ min: 0, max: 10 });
    expect(section.getState().position).toBe(10);
    section.getState().flip();
    expect(viewport.clipping[0].normal.toArray()).toEqual([0, 0, 1]);

    section.getState().setEnabled(false);
    expect(viewport.clipping).toEqual([]);
    expect(viewport.overlay.getObjectByName('pv-section-outline')).toBeUndefined();
    dispose();
  });

  it('the toolbar button toggles the section without taking the tool', async () => {
    const r = renderWithFeatureContext(<SectionButton />);
    const button = r.container.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Section');
    await r.act(() => button.click());
    expect(sectionStore.getState().enabled).toBe(true);
    expect(r.store.getState().tool).toBeNull();
    await r.act(() => button.click());
    expect(sectionStore.getState().enabled).toBe(false);
    r.unmount();
  });
});
