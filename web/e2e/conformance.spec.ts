// Conformance suite (kit). It pins down what features may rely on from the core store, the viewport
// and the app shell (contracts section 10). It passes on the kit's skeleton and must keep passing,
// unmodified, on the viewer core that replaces it.
//
// No baseline pictures: every image check compares screenshots taken in the same run, or samples
// pixels against each other. Screenshots for people to look at go to test-results/conformance/.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PANEL_SLOTS, TOOLBAR_SLOTS } from '../src/contract/feature';
import {
  ensureThree,
  boxOf,
  brightness,
  capture,
  colorDistance,
  countFrames,
  diffPixels,
  isPartDrawn,
  openApp,
  openModel,
  partBox,
  partMatrix,
  pixelsAt,
  projectToScreen,
  screenshot,
  viewportRect,
  visibleBox,
  waitForIdle,
  whenReady,
} from './support/helpers';
import type { Vec3 } from './support/helpers';
import { test as mockTest } from './support/mockFixture';

const AREA = 'conformance';
const EPS = 1e-6;

function expectTranslationMatrix(m: number[] | null, t: Vec3) {
  expect(m).not.toBeNull();
  const expected = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
  for (let i = 0; i < 16; i++) expect(Math.abs(m![i] - expected[i])).toBeLessThan(EPS);
}

function expectVec(actual: number[], expected: number[], tol: number) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(Math.abs(actual[i] - expected[i]), `component ${i} of [${actual}] vs [${expected}]`).toBeLessThanOrEqual(tol);
}

async function setView(page: Page, patch: Record<string, unknown>) {
  await page.evaluate((p) => {
    const s = window.__pv!.store.getState();
    s.setViewState({ stateId: 'assembled', explode: 0, step: null, stateBlend: undefined, ...p });
  }, patch);
}

/**
 * Open options for a test that needs Three.js in the page (ensureThree): the built app on the server
 * project reaches it only through the test feature; the dev server projects need nothing extra.
 */
function threeOptions(): { testFeature?: boolean } {
  return test.info().project.name === 'server' ? { testFeature: true } : {};
}

async function cameraMatrix(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const c = window.__pv!.viewport.camera;
    c.updateMatrixWorld();
    return c.matrixWorld.toArray();
  });
}

/** The 8 corners of the visible box, projected; all must lie inside the viewport. */
async function expectVisibleBoxOnScreen(page: Page) {
  const box = await visibleBox(page);
  expect(box).not.toBeNull();
  const [min, max] = box!;
  const rect = await viewportRect(page);
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]])
      for (const z of [min[2], max[2]]) {
        const p = await projectToScreen(page, [x, y, z]);
        expect(p.x, `corner (${x}, ${y}, ${z})`).toBeGreaterThanOrEqual(rect.x);
        expect(p.x).toBeLessThanOrEqual(rect.x + rect.width);
        expect(p.y).toBeGreaterThanOrEqual(rect.y);
        expect(p.y).toBeLessThanOrEqual(rect.y + rect.height);
      }
}

async function viewIso(page: Page) {
  await page.evaluate(() => window.__pv!.viewport.setView('iso'));
  await waitForIdle(page);
}

// --- Loading ------------------------------------------------------------------------------------

test.describe('loading', () => {
  test('both fixtures load, their part groups exist, and whenReady resolves again for the second', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    let state = await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      return { status: s.status, id: s.model?.id, source: s.source, base: !!window.__pv!.viewport.getPart('Base'), lid: !!window.__pv!.viewport.getPart('Lid') };
    });
    expect(state).toEqual({ status: 'ready', id: 'fixture-two-boxes', source: 'server', base: true, lid: true });
    await waitForIdle(page);
    await screenshot(page, AREA, 'fixture-two-boxes');

    await openModel(page, 'fixture-extras');
    state = await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      return { status: s.status, id: s.model?.id, source: s.source, base: !!window.__pv!.viewport.getPart('Base'), lid: !!window.__pv!.viewport.getPart('Body') };
    });
    expect(state).toEqual({ status: 'ready', id: 'fixture-extras', source: 'server', base: false, lid: true });
    for (const id of ['Body', 'Peg', 'Pad', 'Coupon']) expect(await page.evaluate((p) => !!window.__pv!.viewport.getPart(p), id)).toBe(true);
    await waitForIdle(page);
    await screenshot(page, AREA, 'fixture-extras');
  });

  test('parts are drawn in different colours with dark edge lines', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await viewIso(page);
    const shot = await capture(page);
    const rect = await viewportRect(page);
    const base = await projectToScreen(page, [20, 0, 4]);
    const lid = await projectToScreen(page, [20, 0, 12.5]);
    const edge = await projectToScreen(page, [20, 0, 10]);
    const bg = { x: rect.x + 5, y: rect.y + 5 };
    const near = [-2, -1, 0, 1, 2].map((d) => ({ x: edge.x, y: edge.y + d }));
    const [cBase, cLid, cBg, ...edgePixels] = await pixelsAt(page, shot, [base, lid, bg, ...near]);
    expect(colorDistance(cBase, cLid), 'Base and Lid colours').toBeGreaterThan(40);
    expect(colorDistance(cBase, cBg), 'Base against the background').toBeGreaterThan(40);
    expect(colorDistance(cLid, cBg), 'Lid against the background').toBeGreaterThan(40);
    const darkest = Math.min(...edgePixels.map(brightness));
    expect(darkest, 'edge line between Base and Lid').toBeLessThan(Math.min(brightness(cBase), brightness(cLid)) - 15);
  });

  test('the start page shows the toolbar and the drop hint, and no panel', async ({ page }) => {
    await openApp(page, '#/');
    await expect(page.getByText('Drop model files here')).toBeVisible();
    await expect(page.locator('header.pv-toolbar')).toBeVisible();
    await expect(page.locator('[data-panel]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__pv!.store.getState().status)).toBe('empty');
    await whenReady(page);
    await screenshot(page, AREA, 'start-page');
  });

  test('leaving a model for #/ closes it and removes its parts', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await expect(page.locator('[data-panel]')).toHaveCount(1);
    await page.evaluate(() => {
      window.location.hash = '#/';
    });
    await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().status)).toBe('empty');
    expect(await page.evaluate(() => window.__pv!.viewport.getPart('Base') === undefined)).toBe(true);
    await expect(page.getByText('Drop model files here')).toBeVisible();
    await expect(page.locator('[data-panel]')).toHaveCount(0);
  });
});

// --- Poses ---------------------------------------------------------------------------------------

test.describe('poses', () => {
  test('the exact fixture values of the pose resolver, read from the scene', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const cases: { view: Record<string, unknown>; base: Vec3; lid: Vec3; lidDrawn?: boolean }[] = [
      { view: {}, base: [0, 0, 0], lid: [0, 0, 0] },
      { view: { explode: 0.5 }, base: [0, 0, -10], lid: [0, 0, 12.5] },
      { view: { explode: 1 }, base: [0, 0, -20], lid: [0, 0, 25] },
      { view: { stateId: 'open' }, base: [0, 0, 0], lid: [0, 40, 0] },
      { view: { stateId: 'open', explode: 0.5 }, base: [0, 0, -10], lid: [0, 40, 12.5] },
      { view: { step: { index: 0, progress: 0 } }, base: [0, 0, -20], lid: [0, 0, 30], lidDrawn: false },
      { view: { step: { index: 1, progress: 0.5 } }, base: [0, 0, 0], lid: [0, 0, 15] },
      { view: { step: { index: 1, progress: 1 } }, base: [0, 0, 0], lid: [0, 0, 0] },
      { view: { stateId: 'open', stateBlend: { from: 'assembled', t: 0.5 } }, base: [0, 0, 0], lid: [0, 20, 0] },
      { view: { stateId: 'open', stateBlend: { from: 'assembled', t: 0 } }, base: [0, 0, 0], lid: [0, 0, 0] },
    ];
    for (const c of cases) {
      await setView(page, c.view);
      expectTranslationMatrix(await partMatrix(page, 'Base'), c.base);
      expect(await isPartDrawn(page, 'Base'), JSON.stringify(c.view)).toBe(true);
      if (c.lidDrawn === false) expect(await isPartDrawn(page, 'Lid'), JSON.stringify(c.view)).toBe(false);
      else {
        expectTranslationMatrix(await partMatrix(page, 'Lid'), c.lid);
        expect(await isPartDrawn(page, 'Lid'), JSON.stringify(c.view)).toBe(true);
      }
    }

    await openModel(page, 'fixture-extras');
    for (const view of [{}, { explode: 1 }, { stateId: 'open' }]) {
      await setView(page, view);
      expectTranslationMatrix(await partMatrix(page, 'Peg'), [30, 0, 0]);
      expectTranslationMatrix(await partMatrix(page, 'Body'), [0, 0, 0]);
    }
    expectVec((await partBox(page, 'Peg'))[0], [30, 40, 0], 1e-4);
  });

  test('assemblyOverride replaces the model assembly; effectiveAssembly follows; clearing restores it', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const override = { schema_version: 1, explode: { Base: { direction: [1, 0, 0], distance: 10 } } };
    const r = await page.evaluate((o) => {
      const s = window.__pv!.store;
      s.getState().setAssemblyOverride(o as never);
      s.getState().setViewState({ explode: 1 });
      return { same: s.getState().effectiveAssembly() === s.getState().assemblyOverride, eff: s.getState().effectiveAssembly() };
    }, override);
    expect(r.same).toBe(true);
    expect(r.eff).toEqual(override);
    expectTranslationMatrix(await partMatrix(page, 'Base'), [10, 0, 0]);
    expectTranslationMatrix(await partMatrix(page, 'Lid'), [0, 0, 0]);

    const restored = await page.evaluate(() => {
      const s = window.__pv!.store;
      s.getState().setAssemblyOverride(null);
      return s.getState().effectiveAssembly() === s.getState().model!.assembly;
    });
    expect(restored).toBe(true);
    expectTranslationMatrix(await partMatrix(page, 'Base'), [0, 0, -20]);
    expectTranslationMatrix(await partMatrix(page, 'Lid'), [0, 0, 25]);
  });
});

// --- Visibility, reference parts, resets --------------------------------------------------------

test.describe('visibility', () => {
  test('hidden starts with Coupon; setHidden and setIsolated change what is drawn', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    expect(await page.evaluate(() => [...window.__pv!.store.getState().hidden])).toEqual(['Coupon']);
    expect(await isPartDrawn(page, 'Coupon')).toBe(false);
    for (const id of ['Body', 'Peg', 'Pad']) expect(await isPartDrawn(page, id)).toBe(true);

    await page.evaluate(() => window.__pv!.store.getState().setHidden('Coupon', false));
    expect(await isPartDrawn(page, 'Coupon')).toBe(true);
    await page.evaluate(() => window.__pv!.store.getState().setHidden('Body', true));
    expect(await isPartDrawn(page, 'Body')).toBe(false);

    await page.evaluate(() => window.__pv!.store.getState().setIsolated('Peg'));
    expect(await isPartDrawn(page, 'Peg')).toBe(true);
    for (const id of ['Body', 'Pad', 'Coupon']) expect(await isPartDrawn(page, id)).toBe(false);
    await page.evaluate(() => window.__pv!.store.getState().setIsolated(null));
    for (const id of ['Peg', 'Pad', 'Coupon']) expect(await isPartDrawn(page, id)).toBe(true);
    expect(await isPartDrawn(page, 'Body')).toBe(false);
  });

  test('Pad, a reference part, is drawn at 35 % opacity', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    await viewIso(page);
    const material = await page.evaluate(() => {
      const m = window.__pv!.viewport.getPart('Pad')!.mesh.material as unknown as { opacity: number; transparent: boolean };
      return { opacity: m.opacity, transparent: m.transparent };
    });
    expect(material.transparent).toBe(true);
    expect(material.opacity).toBeCloseTo(0.35, 6);
    await screenshot(page, AREA, 'fixture-extras-reference-pad');
    const pad = await projectToScreen(page, [55, 10, 2]);
    const translucent = (await pixelsAt(page, await capture(page), [pad]))[0];

    // The same part made opaque (an override without reference_parts) is darker on the light background.
    await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      s.setAssemblyOverride({ ...s.model!.assembly!, reference_parts: [] });
    });
    await waitForIdle(page);
    expect(await page.evaluate(() => (window.__pv!.viewport.getPart('Pad')!.mesh.material as unknown as { opacity: number }).opacity)).toBe(1);
    const opaque = (await pixelsAt(page, await capture(page), [pad]))[0];
    expect(brightness(translucent)).toBeGreaterThan(brightness(opaque) + 20);
  });

  test('opening, reloading and closing reset view, hidden, isolation, hover, selection, override and tool', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    const dirty = async () =>
      page.evaluate(() => {
        const s = window.__pv!.store.getState();
        s.setViewState({ explode: 0.5, stateId: 'open', step: { index: 0, progress: 0.3 } });
        s.setHidden('Body', true);
        s.setIsolated('Peg');
        s.setHovered('Pad');
        s.setSelected('Peg');
        s.setAssemblyOverride({ schema_version: 1 });
        s.setTool('measure');
      });
    const snapshot = () =>
      page.evaluate(() => {
        const s = window.__pv!.store.getState();
        return {
          view: { stateId: s.view.stateId, explode: s.view.explode, step: s.view.step, stateBlend: s.view.stateBlend ?? null },
          hidden: [...s.hidden],
          isolated: s.isolated,
          hovered: s.hovered,
          selected: s.selected,
          assemblyOverride: s.assemblyOverride,
          tool: s.tool,
        };
      });
    const clean = (hidden: string[]) => ({
      view: { stateId: 'assembled', explode: 0, step: null, stateBlend: null },
      hidden,
      isolated: null,
      hovered: null,
      selected: null,
      assemblyOverride: null,
      tool: null,
    });

    await dirty();
    await openModel(page, 'fixture-two-boxes');
    expect(await snapshot()).toEqual(clean([]));

    await openModel(page, 'fixture-extras');
    await dirty();
    await page.evaluate(async () => {
      void window.__pv!.store.getState().reloadModel();
      await window.__pv!.whenReady();
    });
    expect(await snapshot()).toEqual(clean(['Coupon']));
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-extras');

    await dirty();
    await page.evaluate(() => window.__pv!.store.getState().closeModel());
    expect(await snapshot()).toEqual(clean([]));
    expect(await page.evaluate(() => ({ status: window.__pv!.store.getState().status, model: window.__pv!.store.getState().model, source: window.__pv!.store.getState().source }))).toEqual({
      status: 'empty',
      model: null,
      source: null,
    });
  });
});

// --- Picking, projection, boxes ------------------------------------------------------------------

test.describe('picking and boxes', () => {
  test('pick at the projected centre of a face returns the part, the point, the normal and the triangle; overlay objects are not picked', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', threeOptions());
    await viewIso(page);
    const top = await projectToScreen(page, [20, 15, 15]);
    const check = async () => {
      const hit = await page.evaluate(({ x, y }) => {
        const r = window.__pv!.viewport.pick(x, y);
        return r && { partId: r.partId, point: r.point.toArray(), normal: r.normal.toArray(), face: r.face.map((v) => v.toArray()) };
      }, top);
      expect(hit).not.toBeNull();
      expect(hit!.partId).toBe('Lid');
      expectVec(hit!.point, [20, 15, 15], 0.5);
      expectVec(hit!.normal, [0, 0, 1], 1e-3);
      expect(hit!.face).toHaveLength(3);
      for (const v of hit!.face) expect(Math.abs(v[2] - 15)).toBeLessThan(1e-4);
      // The hit point lies inside the triangle (barycentric coordinates in x and y).
      const [a, b, c] = hit!.face;
      const p = hit!.point;
      const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / det;
      const l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / det;
      for (const l of [l1, l2, 1 - l1 - l2]) expect(l).toBeGreaterThanOrEqual(-1e-3);
    };
    await check();

    // An overlay plane in front of the lid is not picked.
    await ensureThree(page);
    await page.evaluate(() => {
      const THREE = window.__pvThree!;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0xff00ff, transparent: true, opacity: 0.2 }));
      plane.position.set(20, 15, 16);
      plane.name = 'conformance-overlay';
      window.__pv!.viewport.overlay.add(plane);
      window.__pv!.viewport.requestRender();
    });
    await check();
    expect(await visibleBox(page)).toEqual([
      [0, 0, 0],
      [40, 30, 15],
    ]);

    // Empty space picks nothing.
    const rect = await viewportRect(page);
    expect(await page.evaluate(({ x, y }) => window.__pv!.viewport.pick(x, y), { x: rect.x + 4, y: rect.y + 4 })).toBeNull();
  });

  test('project round-trips through pick; boxes follow poses and skip hidden parts and overlay objects', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', threeOptions());
    await viewIso(page);
    for (const p of [[10, 0, 5], [20, 15, 15], [40, 20, 12]] as Vec3[]) {
      const s = await projectToScreen(page, p);
      const hit = await page.evaluate(({ x, y }) => window.__pv!.viewport.pick(x, y)?.point.toArray() ?? null, s);
      expect(hit, `pick at the projection of ${p}`).not.toBeNull();
      expectVec(hit!, p, 0.3);
    }

    await setView(page, { explode: 1 });
    expect(await partBox(page, 'Lid')).toEqual([
      [0, 0, 35],
      [40, 30, 40],
    ]);
    expect(await partBox(page, 'Base')).toEqual([
      [0, 0, -20],
      [40, 30, -10],
    ]);
    expect(await visibleBox(page)).toEqual([
      [0, 0, -20],
      [40, 30, 40],
    ]);
    await ensureThree(page);
    await page.evaluate(() => {
      const THREE = window.__pvThree!;
      const far = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshBasicMaterial());
      far.position.set(500, 500, 500);
      window.__pv!.viewport.overlay.add(far);
      window.__pv!.store.getState().setHidden('Lid', true);
    });
    expect(await visibleBox(page)).toEqual([
      [0, 0, -20],
      [40, 30, -10],
    ]);
  });
});

// --- Highlight and labels -------------------------------------------------------------------------

test.describe('highlight and labels', () => {
  test('setHighlight keeps one set per source; clearing one leaves the other; clearing both restores the image', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await viewIso(page);
    const at = await projectToScreen(page, [20, 0, 4]);
    const baseline = await capture(page);
    const pixel = async () => (await pixelsAt(page, await capture(page), [at]))[0];
    const base0 = (await pixelsAt(page, baseline, [at]))[0];

    const highlight = (source: string, ids: string[]) =>
      page.evaluate(([s, i]) => window.__pv!.viewport.setHighlight(s as string, i as string[]), [source, ids] as const);
    await highlight('conformance-a', ['Base']);
    await waitForIdle(page);
    expect(colorDistance(await pixel(), base0)).toBeGreaterThan(8);
    await highlight('conformance-b', ['Base']);
    await highlight('conformance-a', []);
    await waitForIdle(page);
    expect(colorDistance(await pixel(), base0), 'source b still highlights Base').toBeGreaterThan(8);
    await highlight('conformance-b', []);
    await waitForIdle(page);
    expect(await diffPixels(page, baseline, await capture(page))).toBe(0);
  });

  test('createLabel appears at the projected position, follows the camera, and dispose removes it', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await viewIso(page);
    await page.evaluate(() => {
      const label = window.__pv!.viewport.createLabel('Conformance label');
      label.position.set(20, 15, 15);
      window.__pv!.viewport.requestRender();
      (window as unknown as { __label: typeof label }).__label = label;
    });
    await waitForIdle(page);
    const label = page.getByText('Conformance label', { exact: true });
    await expect(label).toBeVisible();
    const expectAt = async () => {
      const p = await projectToScreen(page, [20, 15, 15]);
      const b = await boxOf(label);
      expect(Math.abs(b.x + b.width / 2 - p.x)).toBeLessThanOrEqual(3);
      expect(Math.abs(b.y + b.height / 2 - p.y)).toBeLessThanOrEqual(3);
      return p;
    };
    const p1 = await expectAt();
    await screenshot(page, AREA, 'label');

    await page.evaluate(() => window.__pv!.viewport.setView('top'));
    await waitForIdle(page);
    const p2 = await expectAt();
    expect(Math.hypot(p2.x - p1.x, p2.y - p1.y)).toBeGreaterThan(5);

    await page.evaluate(() => (window as unknown as { __label: { setText(t: string): void } }).__label.setText('Changed label'));
    await waitForIdle(page);
    await expect(page.getByText('Changed label', { exact: true })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __label: { setVisible(v: boolean): void } }).__label.setVisible(false));
    await waitForIdle(page);
    await expect(page.getByText('Changed label', { exact: true })).toBeHidden();
    await page.evaluate(() => (window as unknown as { __label: { setVisible(v: boolean): void } }).__label.setVisible(true));
    await waitForIdle(page);
    await expect(page.getByText('Changed label', { exact: true })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __label: { dispose(): void } }).__label.dispose());
    await waitForIdle(page);
    await expect(page.getByText('Changed label', { exact: true })).toHaveCount(0);
  });
});

// --- Camera ------------------------------------------------------------------------------------

test.describe('camera', () => {
  test('fit and every standard view frame the visible parts from the right direction, Z up', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.viewport.fit());
    await waitForIdle(page);
    await expectVisibleBoxOnScreen(page);

    const directions: Record<string, Vec3> = {
      iso: [-1 / Math.sqrt(3), 1 / Math.sqrt(3), -1 / Math.sqrt(3)],
      front: [0, 1, 0],
      back: [0, -1, 0],
      left: [1, 0, 0],
      right: [-1, 0, 0],
      top: [0, 0, -1],
      bottom: [0, 0, 1],
    };
    for (const [view, dir] of Object.entries(directions)) {
      await page.evaluate((v) => window.__pv!.viewport.setView(v as 'iso'), view);
      await waitForIdle(page);
      const look = await page.evaluate(() => {
        const c = window.__pv!.viewport.camera;
        c.updateMatrixWorld();
        return c.getWorldDirection(c.position.clone()).toArray();
      });
      expectVec(look, dir, 0.01);
      await expectVisibleBoxOnScreen(page);
      if (['front', 'back', 'left', 'right', 'iso'].includes(view)) {
        const low = await projectToScreen(page, [20, 15, 0]);
        const high = await projectToScreen(page, [20, 15, 15]);
        expect(high.y, `+Z is up on screen in the ${view} view`).toBeLessThan(low.y);
      }
    }
  });

  test('both projections: camera is the current camera; mmPerPixel is null in perspective and matches the screen in orthographic', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    expect(await page.evaluate(() => window.__pv!.viewport.getProjection())).toBe('perspective');
    expect(await page.evaluate(() => window.__pv!.viewport.mmPerPixel())).toBeNull();
    await page.evaluate(() => {
      (window as unknown as { __cam: unknown }).__cam = window.__pv!.viewport.camera;
      window.__pv!.viewport.setView('front');
    });
    await waitForIdle(page);
    await page.evaluate(() => window.__pv!.viewport.setProjection('orthographic'));
    await waitForIdle(page);
    const ortho = await page.evaluate(() => {
      const vp = window.__pv!.viewport;
      const c = vp.camera as unknown as { isOrthographicCamera?: boolean };
      return { projection: vp.getProjection(), isOrtho: c.isOrthographicCamera === true, changed: vp.camera !== (window as unknown as { __cam: unknown }).__cam, mm: vp.mmPerPixel() };
    });
    expect(ortho.projection).toBe('orthographic');
    expect(ortho.isOrtho).toBe(true);
    expect(ortho.changed).toBe(true);
    expect(ortho.mm).toBeGreaterThan(0);
    const a = await projectToScreen(page, [0, 0, 0]);
    const b = await projectToScreen(page, [40, 0, 0]);
    expect(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) * ortho.mm! - 40)).toBeLessThan(0.4);
    await expectVisibleBoxOnScreen(page);
    await screenshot(page, AREA, 'orthographic-front');

    await page.evaluate(() => window.__pv!.viewport.setProjection('perspective'));
    await waitForIdle(page);
    const persp = await page.evaluate(() => {
      const vp = window.__pv!.viewport;
      return { projection: vp.getProjection(), isPersp: (vp.camera as unknown as { isPerspectiveCamera?: boolean }).isPerspectiveCamera === true, mm: vp.mmPerPixel() };
    });
    expect(persp).toEqual({ projection: 'perspective', isPersp: true, mm: null });
    await expectVisibleBoxOnScreen(page);
  });

  test('setOrbitEnabled(false) blocks orbit dragging; holding a tool does not: orbit stays, clicks do not select, a drag never selects', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await waitForIdle(page);
    const rect = await viewportRect(page);
    const drag = async (from?: { x: number; y: number }) => {
      const x = from?.x ?? rect.x + rect.width / 2;
      const y = from?.y ?? rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y + 20, { steps: 5 });
      await page.mouse.move(x + 150, y + 40, { steps: 5 });
      await page.mouse.up();
      await waitForIdle(page);
    };
    const selected = () => page.evaluate(() => window.__pv!.store.getState().selected);

    let before = await cameraMatrix(page);
    await page.evaluate(() => window.__pv!.viewport.setOrbitEnabled(false));
    await drag();
    expect(await cameraMatrix(page)).toEqual(before);

    // Holding a tool: an orbit drag still moves the camera (contracts section 10) ...
    await page.evaluate(() => {
      window.__pv!.viewport.setOrbitEnabled(true);
      window.__pv!.store.getState().setTool('measure');
    });
    await drag();
    expect(await cameraMatrix(page)).not.toEqual(before);
    // ... and clicking a part does not change `selected`.
    await viewIso(page);
    const lid = await projectToScreen(page, [20, 15, 15]);
    await page.mouse.click(lid.x, lid.y);
    await page.waitForTimeout(150);
    expect(await selected()).toBeNull();
    expect(await page.evaluate(() => window.__pv!.store.getState().tool)).toBe('measure');

    // Without a tool: orbit works, and a drag that starts and ends on a part is not a click.
    await page.evaluate(() => window.__pv!.store.getState().setTool(null));
    await viewIso(page);
    before = await cameraMatrix(page);
    await drag(lid);
    expect(await cameraMatrix(page)).not.toEqual(before);
    expect(await selected()).toBeNull();
    // A press that moves less than 4 px is a click.
    await viewIso(page);
    await page.mouse.move(lid.x, lid.y);
    await page.mouse.down();
    await page.mouse.move(lid.x + 2, lid.y + 1);
    await page.mouse.up();
    await expect.poll(selected).toBe('Lid');
  });
});

// --- Clipping ----------------------------------------------------------------------------------

test.describe('clipping', () => {
  test('a plane at x = 20 removes one half, keeps the other, shows darker back faces, and clearing restores the image exactly', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', threeOptions());
    await viewIso(page);
    const removed = await projectToScreen(page, [30, 15, 15]);
    const kept = await projectToScreen(page, [10, 15, 15]);
    const cut = await projectToScreen(page, [20, 15, 5]);
    const front = await projectToScreen(page, [10, 0, 5]);
    const baseline = await capture(page);

    await ensureThree(page);
    await page.evaluate(() => {
      const THREE = window.__pvThree!;
      window.__pv!.viewport.setClipping([new THREE.Plane(new THREE.Vector3(-1, 0, 0), 20)]);
    });
    await waitForIdle(page);
    const clipped = await screenshot(page, AREA, 'clipping-x20');
    const [bRemoved, bKept] = await pixelsAt(page, baseline, [removed, kept]);
    const [cRemoved, cKept, cCut, cFront] = await pixelsAt(page, clipped, [removed, kept, cut, front]);
    expect(colorDistance(bRemoved, cRemoved), 'the removed half changes').toBeGreaterThan(20);
    expect(colorDistance(bKept, cKept), 'the kept half does not').toBeLessThanOrEqual(2);
    expect(brightness(cCut), 'back faces seen through the cut are darker than front faces').toBeLessThan(brightness(cFront) - 15);

    await page.evaluate(() => window.__pv!.viewport.setClipping([]));
    await waitForIdle(page);
    expect(await diffPixels(page, baseline, await capture(page))).toBe(0);
  });
});

// --- Animation and rendering on demand ------------------------------------------------------------

test.describe('animation', () => {
  test('animate calls back from 0 to 1 and resolves after t = 1', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const values = await page.evaluate(async () => {
      const out: number[] = [];
      await window.__pv!.viewport.animate(1000, (t) => out.push(t));
      return out;
    });
    expect(values.length).toBeGreaterThan(2);
    expect(values[0]).toBeGreaterThanOrEqual(0);
    expect(values[0]).toBeLessThanOrEqual(0.25);
    expect(values[values.length - 1]).toBe(1);
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
  });

  test('animations run concurrently; an aborted one rejects with AbortError and stops while the other finishes', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const r = await page.evaluate(async () => {
      const vp = window.__pv!.viewport;
      const a: number[] = [];
      const b: number[] = [];
      const ctrl = new AbortController();
      const pa = vp.animate(1500, (t) => a.push(t), { signal: ctrl.signal });
      const pb = vp.animate(800, (t) => b.push(t));
      await new Promise((res) => setTimeout(res, 300));
      const bBeforeAbort = b.length;
      ctrl.abort();
      const aAtAbort = a.length;
      let error: { name: string; dom: boolean } | null = null;
      try {
        await pa;
      } catch (e) {
        error = { name: (e as Error).name, dom: e instanceof DOMException };
      }
      await pb;
      await new Promise((res) => setTimeout(res, 200));
      const pre = new AbortController();
      pre.abort();
      let preError: string | null = null;
      let preCalls = 0;
      try {
        await vp.animate(100, () => preCalls++, { signal: pre.signal });
      } catch (e) {
        preError = (e as Error).name;
      }
      return { a, b, aAtAbort, bBeforeAbort, error, preError, preCalls };
    });
    expect(r.aAtAbort).toBeGreaterThan(0);
    expect(r.bBeforeAbort).toBeGreaterThan(0);
    expect(r.a.length).toBe(r.aAtAbort);
    expect(r.a[r.a.length - 1]).toBeLessThan(1);
    expect(r.error).toEqual({ name: 'AbortError', dom: true });
    expect(r.b[r.b.length - 1]).toBe(1);
    expect(r.preError).toBe('AbortError');
    expect(r.preCalls).toBe(0);
  });

  test('closeModel aborts a running animation; afterwards no frame is rendered while idle', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const r = await page.evaluate(async () => {
      const vp = window.__pv!.viewport;
      const calls: number[] = [];
      const p = vp.animate(5000, (t) => calls.push(t));
      await new Promise((res) => setTimeout(res, 200));
      window.__pv!.store.getState().closeModel();
      const atClose = calls.length;
      let error: string | null = null;
      try {
        await p;
      } catch (e) {
        error = (e as Error).name;
      }
      await new Promise((res) => setTimeout(res, 300));
      return { atClose, after: calls.length, error };
    });
    expect(r.error).toBe('AbortError');
    expect(r.atClose).toBeGreaterThan(0);
    expect(r.after).toBe(r.atClose);

    await openModel(page, 'fixture-two-boxes');
    const r2 = await page.evaluate(async () => {
      const p = window.__pv!.viewport.animate(5000, () => {});
      await new Promise((res) => setTimeout(res, 100));
      window.location.hash = '#/m/fixture-extras';
      try {
        await p;
        return 'resolved';
      } catch (e) {
        return (e as Error).name;
      }
    });
    expect(r2, 'opening another model aborts it too').toBe('AbortError');
    await whenReady(page);

    await page.waitForTimeout(500);
    expect(await countFrames(page, 3000)).toBe(0);
  });
});

// --- Pointer ownership and Escape -----------------------------------------------------------------

test.describe('pointer ownership', () => {
  test('with a tool, clicks do not select; Escape releases the tool, then clears isolation, then selection', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await viewIso(page);
    const lid = await projectToScreen(page, [20, 15, 15]);
    const base = await projectToScreen(page, [20, 0, 4]);
    const state = () => page.evaluate(() => {
      const s = window.__pv!.store.getState();
      return { tool: s.tool, selected: s.selected, isolated: s.isolated, hovered: s.hovered };
    });

    await page.evaluate(() => window.__pv!.store.getState().setTool('measure'));
    await page.mouse.move(lid.x, lid.y);
    await page.mouse.click(lid.x, lid.y);
    await page.mouse.move(base.x, base.y, { steps: 3 });
    await page.waitForTimeout(200);
    expect(await state()).toEqual({ tool: 'measure', selected: null, isolated: null, hovered: null });

    await page.keyboard.press('Escape');
    expect((await state()).tool).toBeNull();

    await page.mouse.click(lid.x, lid.y);
    await expect.poll(async () => (await state()).selected).toBe('Lid');
    await page.mouse.move(base.x, base.y, { steps: 3 });
    await expect.poll(async () => (await state()).hovered).toBe('Base');

    await page.evaluate(() => window.__pv!.store.getState().setIsolated('Lid'));
    await page.keyboard.press('Escape');
    expect(await state()).toMatchObject({ isolated: null, selected: 'Lid' });
    await page.keyboard.press('Escape');
    expect(await state()).toMatchObject({ isolated: null, selected: null });

    // Clicking empty space clears the selection.
    await page.mouse.click(lid.x, lid.y);
    await expect.poll(async () => (await state()).selected).toBe('Lid');
    const rect = await viewportRect(page);
    await page.mouse.click(rect.x + 6, rect.y + rect.height - 6);
    await expect.poll(async () => (await state()).selected).toBeNull();
  });
});

// --- Slots (test feature) -------------------------------------------------------------------------

async function expectToolbarLayout(page: Page) {
  const width = page.viewportSize()!.width;
  const toolbar = page.locator('header.pv-toolbar');
  const tb = await boxOf(toolbar);
  expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const boxes: { slot: string; x: number; y: number; width: number; height: number }[] = [];
  for (const slot of TOOLBAR_SLOTS) {
    const buttons = page.locator(`[data-toolbar-slot="${slot}"] button`);
    await expect(buttons).toHaveCount(3);
    for (let i = 0; i < 3; i++) boxes.push({ slot, ...(await boxOf(buttons.nth(i))) });
  }
  const centre = tb.y + tb.height / 2;
  for (const b of boxes) {
    expect(b.width, `${b.slot} control has a size`).toBeGreaterThan(10);
    expect(Math.abs(b.y + b.height / 2 - centre), `${b.slot} control on the toolbar row`).toBeLessThanOrEqual(1.5);
    expect(b.x).toBeGreaterThanOrEqual(tb.x);
    expect(b.x + b.width).toBeLessThanOrEqual(Math.min(tb.x + tb.width, width) + 0.5);
    expect(b.y).toBeGreaterThanOrEqual(tb.y);
    expect(b.y + b.height).toBeLessThanOrEqual(tb.y + tb.height + 0.5);
  }
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].x, `${boxes[i].slot} after ${boxes[i - 1].slot}, without overlap`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width - 0.5);
  }
}

async function expectMenuInside(page: Page, slot: string) {
  const trigger = page.locator(`[data-toolbar-slot="${slot}"] [aria-haspopup="menu"]`);
  await trigger.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const vs = page.viewportSize()!;
  const m = await boxOf(menu);
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.y).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(vs.width);
  expect(m.y + m.height).toBeLessThanOrEqual(vs.height);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await screenshot(page, AREA, `menu-${slot}-${vs.width}x${vs.height}`);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

async function expectPanelAndBottomBar(page: Page) {
  const slots = page.locator('[data-panel-slot]');
  expect(await slots.evaluateAll((els) => els.map((e) => e.getAttribute('data-panel-slot')))).toEqual([...PANEL_SLOTS]);
  let lastY = -Infinity;
  for (const slot of PANEL_SLOTS) {
    const section = page.locator(`[data-panel-slot="${slot}"] [data-test-panel="${slot}"]`);
    await expect(section).toHaveCount(1);
    await expect(section.getByRole('slider')).toHaveCount(1);
    await expect(section.getByRole('combobox')).toHaveCount(1);
    await expect(section.getByRole('spinbutton')).toHaveCount(1);
    const y = await section.evaluate((el) => el.getBoundingClientRect().top + (el.closest('[data-panel]') as HTMLElement).scrollTop);
    expect(y).toBeGreaterThan(lastY);
    lastY = y;
  }
  const panel = page.locator('[data-panel]');
  const pb = await boxOf(panel);
  expect(Math.round(pb.width)).toBe(300);
  const scroll = await panel.evaluate((el) => {
    const before = el.scrollHeight > el.clientHeight;
    el.scrollTop = el.scrollHeight;
    const moved = el.scrollTop > 0;
    el.scrollTop = 0;
    return { before, moved };
  });
  expect(scroll).toEqual({ before: true, moved: true });

  const bar = page.locator('[data-bottom-bar]');
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-test-bottom-bar]')).toBeVisible();
  const bb = await boxOf(bar);
  const vr = await viewportRect(page);
  expect(bb.y).toBeGreaterThanOrEqual(vr.y + vr.height - 0.5);
  expect(bb.y + bb.height).toBeLessThanOrEqual(page.viewportSize()!.height + 0.5);
  expect(vr.x).toBeGreaterThanOrEqual(pb.x + pb.width - 0.5);
}

test.describe('slots', () => {
  test('the real features fit on one toolbar row at 1280 x 720 and 1920 x 1080', async ({ page }) => {
    // No test feature here: whatever features the build contains must fit, so this keeps holding after every merge.
    for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(size);
      await openModel(page, 'fixture-two-boxes');
      await waitForIdle(page);
      const toolbar = page.locator('header.pv-toolbar');
      expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth), `toolbar does not overflow at ${size.width}`).toBe(true);
      const tb = await boxOf(toolbar);
      const controls = page.locator('header.pv-toolbar [data-toolbar-slot] button');
      for (let i = 0; i < (await controls.count()); i++) {
        const b = await boxOf(controls.nth(i));
        expect(b.x + b.width, 'control inside the window').toBeLessThanOrEqual(size.width + 0.5);
        expect(b.y, 'control on the toolbar row').toBeGreaterThanOrEqual(tb.y);
        expect(b.y + b.height, 'control on the toolbar row').toBeLessThanOrEqual(tb.y + tb.height + 0.5);
      }
      await screenshot(page, AREA, `real-toolbar-${size.width}x${size.height}`);
    }
  });

  test('the test feature fills every slot in order, on one row, without clipping, at 1280 x 720 and 1920 x 1080', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openModel(page, 'fixture-two-boxes', { testFeature: 'only' });
    await waitForIdle(page);
    await expectToolbarLayout(page);
    await expectPanelAndBottomBar(page);
    await screenshot(page, AREA, 'slots-1280x720');
    await expectMenuInside(page, 'open');
    await expectMenuInside(page, 'end');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitForIdle(page);
    await expectToolbarLayout(page);
    await expectPanelAndBottomBar(page);
    await screenshot(page, AREA, 'slots-1920x1080');
    await expectMenuInside(page, 'open');
    await expectMenuInside(page, 'end');
  });

  test('entries of different features in one slot appear in `order` order, then by feature id', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', { testFeature: 'only', params: { testFeatureOrder: '1' } });
    const toolsOrder = await page
      .locator('[data-toolbar-slot="tools"] [data-order-probe], [data-toolbar-slot="tools"] [data-test-control="tools:icon"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-order-probe') ?? 'kit-test-feature'));
    expect(toolsOrder).toEqual(['zzz', 'kit-test-feature', 'aaa']);
    const infoOrder = await page
      .locator('[data-panel-slot="info"] [data-order-probe], [data-panel-slot="info"] [data-test-panel="info"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-order-probe') ?? 'kit-test-feature'));
    expect(infoOrder).toEqual(['zzz', 'kit-test-feature', 'aaa']);
  });

  test('the hooks return the store and the viewport in every slot; init runs once; its disposer runs on unmount', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', { testFeature: 'only' });
    const r = await page.evaluate(() => {
      const rec = window.__pvTestFeature!;
      const pv = window.__pv!;
      const places = Object.keys(rec.hooks).sort();
      return {
        places,
        allMatch: places.every((p) => rec.hooks[p].store === pv.store && rec.hooks[p].viewport === pv.viewport),
        statuses: [...new Set(places.map((p) => rec.hooks[p].status))],
        initMatch: rec.initContext?.store === pv.store && rec.initContext?.viewport === pv.viewport,
        inits: rec.inits,
        disposes: rec.disposes,
      };
    });
    expect(r.places).toEqual([...[...PANEL_SLOTS].map((s) => `panel:${s}`), 'bottom', ...[...TOOLBAR_SLOTS].map((s) => `toolbar:${s}`)].sort());
    expect(r.allMatch).toBe(true);
    expect(r.statuses).toEqual(['ready']);
    expect(r.initMatch).toBe(true);
    expect(r.inits).toBe(1);
    expect(r.disposes).toBe(0);

    // Opening another model does not run init again.
    await openModel(page, 'fixture-extras');
    expect(await page.evaluate(() => window.__pvTestFeature!.inits)).toBe(1);

    await page.evaluate(() => window.__pvShell!.unmount());
    expect(await page.evaluate(() => ({ inits: window.__pvTestFeature!.inits, disposes: window.__pvTestFeature!.disposes }))).toEqual({ inits: 1, disposes: 1 });
    await expect(page.locator('header.pv-toolbar')).toHaveCount(0);
  });

  test('menus and fields own their keys: Escape in a menu or a text field does not reach the app shortcuts', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes', { testFeature: 'only' });
    await page.evaluate(() => window.__pv!.store.getState().setSelected('Lid'));

    await page.locator('[data-toolbar-slot="view"] [aria-haspopup="menu"]').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBe('Lid');

    const field = page.locator('[data-panel-slot="info"]').getByRole('spinbutton');
    await field.click();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBe('Lid');

    await field.blur();
    await page.locator('body').click({ position: { x: 640, y: 400 }, force: true });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBeNull();
  });
});

// --- Data modes ------------------------------------------------------------------------------------

test.describe('data modes', () => {
  test('static mode: api.canWrite is false', async ({ page }) => {
    test.skip(test.info().project.name === 'server', 'Static mode only: the server project runs in api mode, and /src modules exist only on the Vite dev server.');
    await openApp(page, '#/');
    const canWrite = await page.evaluate(async () => {
      const url = '/src/contract/api.ts';
      const mod = (await import(/* @vite-ignore */ url)) as typeof import('../src/contract/api');
      return mod.api.canWrite;
    });
    expect(canWrite).toBe(false);
  });

  mockTest('mock mode: open by path, load, put an assembly, delete @mock', async ({ page, mockApi }) => {
    await openApp(page, '#/');
    const opened = await page.evaluate(async () => {
      const url = '/src/contract/api.ts';
      const { api } = (await import(/* @vite-ignore */ url)) as typeof import('../src/contract/api');
      return { canWrite: api.canWrite, ...(await api.openPath('C:/conformance/drawer_box.FCStd')) };
    });
    expect(opened.canWrite).toBe(true);
    const id = opened.id;
    expect(mockApi.hasModel(id)).toBe(true);

    await openModel(page, id);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.assembly ?? null)).toBeNull();
    expect(mockApi.requestsTo('GET', `/api/models/${id}/status`).length).toBeGreaterThan(0);

    const put = await page.evaluate(async (modelId) => {
      const url = '/src/contract/api.ts';
      const { api } = (await import(/* @vite-ignore */ url)) as typeof import('../src/contract/api');
      return api.putAssembly(modelId, { schema_version: 1, explode: { Base: { direction: [1, 0, 0], distance: 10 } } });
    }, id);
    expect(put.assembly.explode?.Base).toEqual({ direction: [1, 0, 0], distance: 10 });

    await page.evaluate(async () => {
      void window.__pv!.store.getState().reloadModel();
      await window.__pv!.whenReady();
      window.__pv!.store.getState().setViewState({ explode: 1 });
    });
    expectTranslationMatrix(await partMatrix(page, 'Base'), [10, 0, 0]);

    const deleted = await page.evaluate(async (modelId) => {
      const url = '/src/contract/api.ts';
      const { api, ApiError } = (await import(/* @vite-ignore */ url)) as typeof import('../src/contract/api');
      await api.deleteModel(modelId);
      try {
        await api.getModel(modelId);
        return null;
      } catch (e) {
        return { isApiError: e instanceof ApiError, status: (e as { status: number }).status };
      }
    }, id);
    expect(deleted).toEqual({ isApiError: true, status: 404 });
    expect(mockApi.requestsTo('DELETE', `/api/models/${id}`)[0].status).toBe(204);
  });

  mockTest('loading displays: "Exporting model" during an export, then the model @mock', async ({ page, mockApi }) => {
    const id = mockApi.addModel({ title: 'conformance slow model', export: { polls: 4 } });
    await openApp(page, `#/m/${id}`);
    await expect(page.getByText('Exporting model')).toBeVisible();
    await screenshot(page, AREA, 'exporting');
    await whenReady(page);
    await expect(page.getByText('Exporting model')).toHaveCount(0);
    expect(await page.evaluate(() => ({ status: window.__pv!.store.getState().status, base: !!window.__pv!.viewport.getPart('Base') }))).toEqual({ status: 'ready', base: true });
    expect(mockApi.requestsTo('GET', `/api/models/${id}/status`).length).toBeGreaterThanOrEqual(4);
  });

  mockTest('loading displays: a failed export shows the server message, and Retry requests the model again @mock', async ({ page, mockApi }) => {
    const id = mockApi.addModel({ title: 'conformance broken model', export: { polls: 1, error: 'The file holds no solid shape' } });
    await openApp(page, `#/m/${id}`);
    const failure = await page.evaluate(() => window.__pv!.whenReady().then(() => null, (e: Error) => e.message));
    expect(failure).toContain('The file holds no solid shape');
    expect(await page.evaluate(() => window.__pv!.store.getState().status)).toBe('error');
    await expect(page.getByText('The file holds no solid shape')).toBeVisible();
    await screenshot(page, AREA, 'export-error');
    const before = mockApi.requestsTo('GET', `/api/models/${id}`).length;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => mockApi.requestsTo('GET', `/api/models/${id}`).length).toBeGreaterThan(before);
    await expect(page.getByText('The file holds no solid shape')).toBeVisible();
  });
});
