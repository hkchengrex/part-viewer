// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore } from '../../testing';
import { GRID_NAME, LINES_NAME, attachDimensions } from './attach';
import { createDisplayStore } from './store';

function setup(fixture: 'fixture-two-boxes' | 'fixture-extras' | null = 'fixture-two-boxes') {
  const store = createTestStore({ fixture });
  const viewport = new FakeViewport({ store });
  const display = createDisplayStore();
  const dispose = attachDimensions({ viewport, store }, display);
  const grid = () => viewport.overlay.getObjectByName(GRID_NAME)!;
  const lines = () => viewport.overlay.getObjectByName(LINES_NAME) as THREE.LineSegments;
  const texts = () => viewport.labels.filter((l) => !l.disposed && l.visible && l.text.endsWith(' mm')).map((l) => l.text);
  return { store, viewport, display, dispose, grid, lines, texts };
}

describe('dimensions feature', () => {
  it('a 200 mm default grid with no model; a model grid under the model when one is open', async () => {
    const t = setup(null);
    expect(t.grid().userData.layout).toMatchObject({ minX: -100, maxX: 100, z: 0 });
    await t.store.getState().openModel('fixture-two-boxes');
    expect(t.grid().userData.layout).toMatchObject({ minX: -10, maxX: 50, minY: -10, maxY: 40, z: 0, minor: 1, major: 10 });
    t.dispose();
    expect(t.viewport.overlay.getObjectByName(GRID_NAME)).toBeUndefined();
    expect(t.viewport.labels.every((l) => l.disposed)).toBe(true);
  });

  it('dimension labels follow the visible box, the selection, and explode; the grid stays put', () => {
    const t = setup();
    t.viewport.renderFrame();
    expect(t.texts()).toEqual(['40 mm', '30 mm', '15 mm']);
    const layout = { ...t.grid().userData.layout };

    t.store.getState().setHidden('Lid', true);
    t.viewport.renderFrame();
    expect(t.texts()).toEqual(['40 mm', '30 mm', '10 mm']);
    t.store.getState().setHidden('Lid', false);

    t.store.getState().setSelected('Lid');
    t.viewport.renderFrame();
    expect(t.texts()).toEqual(['40 mm', '30 mm', '5 mm']);
    t.store.getState().setSelected(null);

    t.store.getState().setViewState({ explode: 1 });
    t.viewport.renderFrame();
    expect(t.texts()).toEqual(['40 mm', '30 mm', '60 mm']);
    expect(t.grid().userData.layout).toEqual(layout);
    t.dispose();
  });

  it('the toggles hide the grid and the lines', () => {
    const t = setup();
    t.viewport.renderFrame();
    expect(t.lines().visible).toBe(true);
    t.display.getState().setDimensions(false);
    t.viewport.renderFrame();
    expect(t.lines().visible).toBe(false);
    expect(t.texts()).toEqual([]);
    t.display.getState().setGrid(false);
    expect(t.grid().visible).toBe(false);
    t.display.getState().setGrid(true);
    expect(t.grid().visible).toBe(true);
    t.dispose();
  });
});
