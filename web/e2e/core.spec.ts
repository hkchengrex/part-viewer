// Viewer core: the parts panel, the grid and dimension lines, loading states, layout and on-demand
// rendering, on the fixtures (agent C). Screenshots go to test-results/core/.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PALETTE } from '../../shared/palette';
import {
  boxOf,
  brightness,
  capture,
  colorDistance,
  countFrames,
  isPartDrawn,
  openApp,
  openModel,
  partBox,
  pixelsAt,
  projectToScreen,
  screenshot,
  viewportRect,
  waitForIdle,
  whenReady,
} from './support/helpers';
import type { Rgba } from './support/helpers';
import { builtFiles } from './support/built';
import { test as mockTest } from './support/mockFixture';

const AREA = 'core';

/** The visible dimension labels (grid labels carry no unit), with their boxes. */
async function dimensionLabels(page: Page): Promise<{ text: string; x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.pv-scene-label')]
      .filter((e) => e.style.display !== 'none' && e.offsetParent !== null && / mm$/.test(e.textContent ?? ''))
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { text: e.textContent!, x: r.left, y: r.top, width: r.width, height: r.height };
      }),
  );
}

async function dimensionTexts(page: Page): Promise<string[]> {
  return (await dimensionLabels(page)).map((l) => l.text);
}

async function gridLayout(page: Page): Promise<Record<string, number> | null> {
  return page.evaluate(() => (window.__pv!.viewport.overlay.getObjectByName('dimensions:grid')?.userData.layout as Record<string, number>) ?? null);
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Index of the palette colour whose hue is nearest to a shaded pixel (shading changes brightness, not hue). */
function nearestPalette(c: Rgba): number {
  const norm = (v: number[]) => {
    const s = v[0] + v[1] + v[2] || 1;
    return [v[0] / s, v[1] / s, v[2] / s];
  };
  const p = norm(c);
  let best = 0;
  let bestD = Infinity;
  PALETTE.forEach((hex, i) => {
    const q = norm(hexRgb(hex));
    const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function row(page: Page, partId: string) {
  return page.locator(`[role="listitem"]:has([data-part-row="${partId}"])`);
}

test.describe('parts and dimensions', () => {
  test('1. fixture-two-boxes: size in the info panel, two palette colours, edges', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.viewport.setView('iso'));
    await waitForIdle(page);
    await expect(page.locator('[data-info="size"]')).toHaveText('40 x 30 x 15 mm');
    await expect(page.locator('[data-info="parts"]')).toHaveText('2 parts');
    const shot = await screenshot(page, AREA, '1-two-boxes');
    const base = await projectToScreen(page, [20, 0, 4]);
    const lid = await projectToScreen(page, [20, 0, 12.5]);
    const edge = await projectToScreen(page, [20, 0, 10]);
    const near = [-2, -1, 0, 1, 2].map((d) => ({ x: edge.x, y: edge.y + d }));
    const [cBase, cLid, ...edgePx] = await pixelsAt(page, shot, [base, lid, ...near]);
    expect(nearestPalette(cBase), `Base colour ${cBase}`).toBe(0);
    expect(nearestPalette(cLid), `Lid colour ${cLid}`).toBe(1);
    expect(colorDistance(cBase, cLid)).toBeGreaterThan(60);
    expect(Math.min(...edgePx.map(brightness))).toBeLessThan(Math.min(brightness(cBase), brightness(cLid)) - 15);
    expect(await dimensionTexts(page)).toEqual(['40 mm', '30 mm', '15 mm']);
  });

  test('2. hiding Lid: the Z dimension reads 10 mm', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await row(page, 'Lid').getByRole('button', { name: 'Hide Lid' }).click();
    expect(await isPartDrawn(page, 'Lid')).toBe(false);
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual(['40 mm', '30 mm', '10 mm']);
    await expect(page.locator('[data-info="size"]')).toHaveText('40 x 30 x 10 mm');
    await expect(row(page, 'Lid')).toContainText('hidden');
    await screenshot(page, AREA, '2-lid-hidden');
  });

  test('3. isolate Base, then Escape: visibility returns', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await row(page, 'Base').getByRole('button', { name: 'Isolate Base' }).click();
    expect(await page.evaluate(() => window.__pv!.store.getState().isolated)).toBe('Base');
    expect(await isPartDrawn(page, 'Lid')).toBe(false);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__pv!.store.getState().isolated)).toBeNull();
    expect(await isPartDrawn(page, 'Lid')).toBe(true);
    expect(await isPartDrawn(page, 'Base')).toBe(true);
  });

  test('4. selecting Lid: its row shows its size; the dimension lines move to it', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await row(page, 'Lid').locator('button.pv-list-item-main').click();
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBe('Lid');
    await expect(row(page, 'Lid')).toContainText('40 x 30 x 5 mm');
    await expect(row(page, 'Lid')).toContainText('triangles');
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual(['40 mm', '30 mm', '5 mm']);
    // The Z label sits at the height of the lid (z 10 to 15), not of the whole model.
    const z = (await dimensionLabels(page)).find((l) => l.text === '5 mm')!;
    const top = await projectToScreen(page, [42, 30, 15]);
    const bottom = await projectToScreen(page, [42, 30, 10]);
    const mid = z.y + z.height / 2;
    expect(mid).toBeGreaterThan(Math.min(top.y, bottom.y) - 6);
    expect(mid).toBeLessThan(Math.max(top.y, bottom.y) + 6);
    await screenshot(page, AREA, '4-lid-selected');
  });

  test('5. fixture-extras: Pad is a translucent reference; Coupon starts hidden and can be shown; Peg is placed', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    await expect(row(page, 'Pad')).toContainText('reference');
    expect(await page.evaluate(() => (window.__pv!.viewport.getPart('Pad')!.mesh.material as unknown as { opacity: number }).opacity)).toBeCloseTo(0.35, 6);
    await expect(row(page, 'Coupon')).toContainText('hidden');
    await expect(row(page, 'Coupon')).toHaveClass(/pv-list-item--muted/);
    expect(await isPartDrawn(page, 'Coupon')).toBe(false);
    await waitForIdle(page);
    await screenshot(page, AREA, '5-extras');
    await row(page, 'Coupon').getByRole('button', { name: 'Show Coupon' }).click();
    expect(await isPartDrawn(page, 'Coupon')).toBe(true);
    await expect(row(page, 'Coupon')).not.toContainText('hidden');
    const peg = await partBox(page, 'Peg');
    expect(peg[0][0]).toBeCloseTo(30, 4);
    expect(peg[1][0]).toBeCloseTo(40, 4);
    await waitForIdle(page);
    await screenshot(page, AREA, '5-extras-coupon-shown');
  });

  test('isolating a hidden part shows it: Isolate Coupon, and select plus i', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    expect(await isPartDrawn(page, 'Coupon')).toBe(false);
    await row(page, 'Coupon').getByRole('button', { name: 'Isolate Coupon' }).click();
    expect(await isPartDrawn(page, 'Coupon')).toBe(true);
    for (const id of ['Body', 'Peg', 'Pad']) expect(await isPartDrawn(page, id)).toBe(false);
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual(['20 mm', '20 mm', '2 mm']);
    await screenshot(page, AREA, 'isolate-hidden-coupon');
    // Ending the isolation leaves it hidden, as it was.
    await row(page, 'Coupon').getByRole('button', { name: 'Stop isolating Coupon' }).click();
    expect(await isPartDrawn(page, 'Coupon')).toBe(false);

    await row(page, 'Coupon').locator('button.pv-list-item-main').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('i');
    expect(await page.evaluate(() => window.__pv!.store.getState().isolated)).toBe('Coupon');
    expect(await isPartDrawn(page, 'Coupon')).toBe(true);
    expect(await isPartDrawn(page, 'Body')).toBe(false);
  });

  test('6. explode: the dimension lines grow with the model; the grid stays put', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await waitForIdle(page);
    const before = await gridLayout(page);
    expect(before).toMatchObject({ minX: -10, maxX: 50, minY: -10, maxY: 40, z: 0 });
    await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 1 }));
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual(['40 mm', '30 mm', '60 mm']);
    expect(await gridLayout(page)).toEqual(before);
    await page.evaluate(() => window.__pv!.viewport.fit());
    await waitForIdle(page);
    await screenshot(page, AREA, '6-exploded');
  });

  test('7. the start page has the default grid and the hint; closing a model returns to it with no parts left', async ({ page }) => {
    await openApp(page, '#/');
    await whenReady(page);
    await expect(page.getByText('Drop model files here')).toBeVisible();
    await expect(page.locator('[data-panel]')).toHaveCount(0);
    expect(await gridLayout(page)).toMatchObject({ minX: -100, maxX: 100, minY: -100, maxY: 100, z: 0, minor: 10, major: 50 });
    await waitForIdle(page);
    await screenshot(page, AREA, '7-start-page');

    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.store.getState().closeModel());
    await expect(page.getByText('Drop model files here')).toBeVisible();
    await expect(page.locator('[data-panel]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__pv!.viewport.scene.getObjectByName('parts')!.children.length)).toBe(0);
    expect(await gridLayout(page)).toMatchObject({ minX: -100, maxX: 100 });
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual([]);
    await screenshot(page, AREA, '7-after-close');
  });

  test('9. at 1280 x 720 and 1920 x 1080 the panel and the dimension labels neither overlap nor clip', async ({ page }) => {
    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      for (const id of ['fixture-two-boxes', 'fixture-extras']) {
        await openModel(page, id);
        await waitForIdle(page);
        const rect = await viewportRect(page);
        const panel = await boxOf(page.locator('[data-panel]'));
        const labels = await dimensionLabels(page);
        expect(labels).toHaveLength(3);
        for (const l of labels) {
          expect(l.x, `${l.text} left`).toBeGreaterThanOrEqual(rect.x);
          expect(l.x).toBeGreaterThanOrEqual(panel.x + panel.width);
          expect(l.x + l.width, `${l.text} right`).toBeLessThanOrEqual(rect.x + rect.width);
          expect(l.y, `${l.text} top`).toBeGreaterThanOrEqual(rect.y);
          expect(l.y + l.height, `${l.text} bottom`).toBeLessThanOrEqual(rect.y + rect.height);
        }
        for (let i = 0; i < labels.length; i++)
          for (let j = i + 1; j < labels.length; j++) {
            const a = labels[i];
            const b = labels[j];
            const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
            expect(overlap, `${a.text} and ${b.text} overlap`).toBe(false);
          }
        // The panel itself is not clipped horizontally.
        expect(await page.locator('[data-panel]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await screenshot(page, AREA, `9-${id}-${width}x${height}`);
      }
    }
  });

  test('near ground level the grid labels give way: no two scene labels overlap', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.viewport.setView('iso'));
    await waitForIdle(page);
    // Orbit down from the iso view (35 degrees up) to a few degrees above the grid and zoom out: the
    // grid is seen almost edge-on, its labels in one row with the dimension labels.
    const rect = await viewportRect(page);
    const cx = rect.x + rect.width * 0.75;
    const cy = rect.y + rect.height * 0.5;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 57, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
    await waitForIdle(page);
    const back = await page.evaluate(() => {
      const c = window.__pv!.viewport.camera;
      c.updateMatrixWorld();
      return c.matrixWorld.elements.slice(8, 11);
    });
    console.log(`[core] edge-on view: back.z ${back[2].toFixed(3)}`);
    expect(back[2], 'the camera is a few degrees above the grid plane').toBeGreaterThan(0.01);
    expect(back[2]).toBeLessThan(0.25);
    // Neither grid edge is seen end on, so every grid label that gives way does so for an overlap.
    expect(Math.abs(back[0])).toBeLessThan(0.9);
    expect(Math.abs(back[1])).toBeLessThan(0.9);
    const labels = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.pv-scene-label')].map((e) => {
        const r = e.getBoundingClientRect();
        const shown = e.style.display !== 'none' && e.offsetParent !== null;
        return { text: e.textContent!, shown, x: r.left, y: r.top, width: r.width, height: r.height };
      }),
    );
    const shown = labels.filter((l) => l.shown);
    const grid = labels.filter((l) => !/ mm$/.test(l.text));
    expect(shown.filter((l) => / mm$/.test(l.text)).length, 'dimension labels shown').toBeGreaterThanOrEqual(2);
    expect(grid.filter((l) => l.shown).length, 'some grid labels stay').toBeGreaterThan(0);
    expect(grid.filter((l) => !l.shown).length, 'some grid labels give way').toBeGreaterThan(0);
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i];
        const b = shown[j];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `"${a.text}" and "${b.text}" overlap`).toBe(false);
      }
    await screenshot(page, AREA, 'grid-edge-on-labels');
  });

  test('grid numbers give way to labels of other features made with createLabel; nothing flickers', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await waitForIdle(page);
    type Shown = { text: string; x: number; y: number; width: number; height: number };
    const shownLabels = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.pv-scene-label')]
          .filter((e) => e.style.display !== 'none' && e.offsetParent !== null)
          .map((e) => {
            const r = e.getBoundingClientRect();
            return { text: e.textContent!, x: r.left, y: r.top, width: r.width, height: r.height };
          }),
      );
    const isGrid = (l: Shown) => /^-?\d+(\.\d+)?$/.test(l.text);
    const overlaps = (a: Shown, b: Shown) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const before = (await shownLabels()).filter(isGrid);
    expect(before.length).toBeGreaterThan(4);

    // Two labels of "another feature", anchored where two of the front-edge grid numbers are (x = 0 and
    // x = 20 at the front edge): a reference object's name and a ruler tick value.
    const layout = (await gridLayout(page))!;
    await page.evaluate((g) => {
      const gap = Math.max(g.major * 0.3, g.minor * 2);
      const vp = window.__pv!.viewport;
      const a = vp.createLabel('Credit card');
      a.position.set(0, g.minY - gap, g.z);
      const b = vp.createLabel('Ruler tick');
      b.position.set(20, g.minY - gap, g.z);
      (window as unknown as { __coreForeign: unknown[] }).__coreForeign = [a, b];
      vp.requestRender();
    }, layout);
    await waitForIdle(page);
    const after = await shownLabels();
    const foreign = after.filter((l) => l.text === 'Credit card' || l.text === 'Ruler tick');
    expect(foreign).toHaveLength(2);
    const gridAfter = after.filter(isGrid);
    // No grid number overlaps a foreign label; the ones that did are gone; every other one stays.
    for (const g of gridAfter) for (const f of foreign) expect(overlaps(g, f), `grid "${g.text}" under "${f.text}"`).toBe(false);
    const covered = before.filter((g) => foreign.some((f) => overlaps(g, f)));
    expect(covered.length, 'grid numbers that were under the new labels').toBeGreaterThanOrEqual(2);
    const kept = before.filter((g) => !covered.includes(g));
    for (const g of kept)
      expect(gridAfter.some((a) => a.text === g.text && Math.abs(a.x - g.x) < 1 && Math.abs(a.y - g.y) < 1), `grid "${g.text}" stays`).toBe(true);
    await screenshot(page, AREA, 'grid-gives-way-to-foreign-labels');

    // Ten frames with nothing moving: no label changes its visibility.
    const states = await page.evaluate(async () => {
      const vp = window.__pv!.viewport;
      const out: string[] = [];
      for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => {
          const remove = vp.onBeforeRender(() => {
            remove();
            requestAnimationFrame(() => resolve());
          });
          vp.requestRender();
        });
        out.push([...document.querySelectorAll<HTMLElement>('.pv-scene-label')].map((e) => (e.style.display === 'none' ? '0' : '1')).join(''));
      }
      return out;
    });
    expect(new Set(states).size, 'label visibility is the same in all ten frames').toBe(1);
    // And the viewport settles: no frame is drawn while idle.
    await waitForIdle(page);
    expect(await countFrames(page, 1000)).toBe(0);

    // Removing the foreign labels brings the grid numbers back.
    await page.evaluate(() => {
      for (const l of (window as unknown as { __coreForeign: { dispose(): void }[] }).__coreForeign) l.dispose();
    });
    await waitForIdle(page);
    expect((await shownLabels()).filter(isGrid).length).toBe(before.length);
  });

  test('10. idle for five seconds: no frame is rendered', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await waitForIdle(page);
    expect(await countFrames(page, 5000)).toBe(0);
  });

  test('toggles: g hides the grid, d hides the dimension lines', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await waitForIdle(page);
    await page.keyboard.press('d');
    await waitForIdle(page);
    expect(await dimensionTexts(page)).toEqual([]);
    await expect(page.getByRole('button', { name: 'Dimensions' })).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('g');
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('dimensions:grid')!.visible)).toBe(false);
    await page.getByRole('button', { name: 'Grid' }).click();
    await page.getByRole('button', { name: 'Dimensions' }).click();
    await waitForIdle(page);
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('dimensions:grid')!.visible)).toBe(true);
    expect(await dimensionTexts(page)).toEqual(['40 mm', '30 mm', '15 mm']);
  });

  test('hovering a row highlights the part; hovering the part highlights the row', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.viewport.setView('iso'));
    await waitForIdle(page);
    const at = await projectToScreen(page, [20, 0, 4]);
    const plain = (await pixelsAt(page, await capture(page), [at]))[0];
    await row(page, 'Base').hover();
    await waitForIdle(page);
    expect(await page.evaluate(() => window.__pv!.store.getState().hovered)).toBe('Base');
    const lit = (await pixelsAt(page, await capture(page), [at]))[0];
    expect(colorDistance(plain, lit)).toBeGreaterThan(8);
    const lid = await projectToScreen(page, [20, 15, 15]);
    await page.mouse.move(lid.x, lid.y, { steps: 3 });
    await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().hovered)).toBe('Lid');
    await expect(row(page, 'Lid')).toHaveClass(/pv-list-item--highlighted/);
  });
});

// --- Loading states with the API mock --------------------------------------------------------------

mockTest('8. loading states: export then model; a second open during an export wins; a failure, then reload @mock', async ({ page, mockApi }) => {
  const slow = mockApi.addModel({ title: 'core slow model', export: { polls: 4 } });
  const second = mockApi.addModel({ title: 'core second model', base: 'fixture-extras' });
  const broken = mockApi.addModel({ title: 'core broken model', export: { polls: 1, error: 'The file holds no solid shape' } });

  await openApp(page, `#/m/${slow}`);
  await expect(page.getByText('Exporting model')).toBeVisible();
  await whenReady(page);
  expect(await page.evaluate(() => window.__pv!.store.getState().model?.title)).toBe('core slow model');
  await waitForIdle(page);
  await screenshot(page, AREA, '8-after-export');

  // Another export of the first model, interrupted by opening the second.
  mockApi.touchSource(slow, { polls: 4 });
  await page.evaluate(() => (window.location.hash = '#/'));
  await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().status)).toBe('empty');
  await page.evaluate((id) => (window.location.hash = `#/m/${id}`), slow);
  await expect(page.getByText('Exporting model')).toBeVisible();
  await page.evaluate((id) => (window.location.hash = `#/m/${id}`), second);
  await whenReady(page);
  const seen = await page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const ids: string[] = [];
        const un = window.__pv!.store.subscribe((s) => ids.push(s.model?.id ?? 'none'));
        setTimeout(() => {
          un();
          resolve(ids);
        }, 3500);
      }),
  );
  expect(seen.filter((id) => id === slow)).toEqual([]);
  expect(await page.evaluate(() => window.__pv!.store.getState().model?.title)).toBe('core second model');

  await page.evaluate((id) => (window.location.hash = `#/m/${id}`), broken);
  const failure = await page.evaluate(() => window.__pv!.whenReady().then(() => null, (e: Error) => e.message));
  expect(failure).toContain('The file holds no solid shape');
  expect(await page.evaluate(() => window.__pv!.store.getState().status)).toBe('error');
  await screenshot(page, AREA, '8-error');
  const before = mockApi.requestsTo('GET', `/api/models/${broken}`).length;
  await page.evaluate(() => window.__pv!.store.getState().reloadModel());
  expect(mockApi.requestsTo('GET', `/api/models/${broken}`).length).toBeGreaterThan(before);
  expect(await page.evaluate(() => window.__pv!.store.getState().status)).toBe('error');
});

// --- A CAD file on the real server ------------------------------------------------------------------

{
  const ref = { name: 'built document' };
  test('a CAD file loads and renders; time to whenReady is recorded @server', async ({ page }) => {
    test.setTimeout(300_000);
    const res = await page.request.post('/api/open', { data: { path: builtFiles().cad } });
    expect(res.ok(), await res.text()).toBe(true);
    const { id } = (await res.json()) as { id: string };
    // The first open exports; time the load from the cache afterwards as well.
    let start = Date.now();
    await openModel(page, id, { testFeature: true });
    const firstMs = Date.now() - start;
    await openApp(page, '#/', { testFeature: true });
    start = Date.now();
    await openModel(page, id);
    const cachedMs = Date.now() - start;
    test.info().annotations.push({ type: 'timing', description: `${ref.name}: first open ${firstMs} ms, cached ${cachedMs} ms to whenReady` });
    console.log(`[core] ${ref.name}: first open ${firstMs} ms, cached ${cachedMs} ms to whenReady`);
    const parts = await page.evaluate(() => window.__pv!.store.getState().model!.parts.length);
    expect(parts).toBeGreaterThan(0);

    // Exact posed boxes stay cheap: every part turned 30 degrees (a vertex pass per part), then the same
    // pose again (cached), then frames rendered during a one-second state animation.
    const cost = await page.evaluate(async () => {
      const pv = window.__pv!;
      const s = pv.store.getState();
      const poses: Record<string, unknown> = {};
      for (const p of s.model!.parts) poses[p.id] = { rotate: { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 30 } };
      s.setAssemblyOverride({ schema_version: 1, states: [{ id: 'turned', poses }] } as never);
      // Timed together with the state change: subscribers of the store (the dimensions, other features)
      // may ask for the boxes of the new pose before setViewState returns.
      let t = performance.now();
      s.setViewState({ stateId: 'turned' });
      pv.viewport.getVisibleBox();
      const rotatedMs = performance.now() - t;
      const first = pv.viewport.getPart(s.model!.parts[0].id)!.group;
      first.updateMatrixWorld(true);
      const turned = Math.abs(first.matrixWorld.elements[1]) > 0.4;
      t = performance.now();
      for (let i = 0; i < 10; i++) pv.viewport.getVisibleBox();
      const cachedMs = (performance.now() - t) / 10;
      let frames = 0;
      const remove = pv.viewport.onBeforeRender(() => frames++);
      t = performance.now();
      await pv.viewport.animate(1000, (u) => pv.store.getState().setViewState({ stateId: 'turned', stateBlend: { from: 'assembled', t: u } }));
      const animMs = performance.now() - t;
      remove();
      s.setAssemblyOverride(null);
      s.setViewState({ stateId: 'assembled', stateBlend: undefined });
      return { rotatedMs, cachedMs, fps: (frames * 1000) / animMs, turned, triangles: s.model!.parts.reduce((n, p) => n + p.triangles, 0) };
    });
    expect(cost.turned, 'the parts are turned by the state').toBe(true);
    console.log(`[core] ${ref.name}: ${cost.turned ? 'turned' : 'NOT turned'}, ${cost.triangles} triangles`);
    console.log(`[core] ${ref.name}: turning every part 30 degrees and its exact boxes ${cost.rotatedMs.toFixed(1)} ms, ${cost.cachedMs.toFixed(2)} ms cached; ${cost.fps.toFixed(1)} frames/s while every part rotates (software rendering)`);
    test.info().annotations.push({ type: 'cost', description: JSON.stringify(cost) });
    await waitForIdle(page, 300, 60_000);
    const shot = await screenshot(page, AREA, `server-${ref.name.replace(/ /g, '-')}`);
    const rect = await viewportRect(page);
    const centre = (await pixelsAt(page, shot, [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }]))[0];
    const corner = (await pixelsAt(page, shot, [{ x: rect.x + 3, y: rect.y + 3 }]))[0];
    expect(colorDistance(centre, corner), 'something is drawn in the middle of the view').toBeGreaterThan(10);
  });
}
