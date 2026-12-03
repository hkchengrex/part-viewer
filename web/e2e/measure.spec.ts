// Measurement and inspection (agent F): the measure tool, reference objects, views with the scale bar
// and the section plane, on fixture-two-boxes. Picks are driven by projecting known world points to
// the screen and clicking there; every image check compares screenshots taken in the same run.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  capture,
  colorDistance,
  brightness,
  countFrames,
  diffPixels,
  ensureThree,
  openApp,
  openModel,
  pixelsAt,
  projectToScreen,
  screenshot,
  viewportRect,
  visibleBox,
  waitForIdle,
} from './support/helpers';
import type { Vec3 } from './support/helpers';
import { builtFiles } from './support/built';

const AREA = 'measure';

// --- Helpers -------------------------------------------------------------------------------------

function panel(page: Page): Locator {
  return page.locator('section[aria-label="Measurements"]');
}

function values(page: Page): Locator {
  return panel(page).locator('[role="listitem"] .pv-list-item-label');
}

async function cameraMatrix(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const c = window.__pv!.viewport.camera;
    c.updateMatrixWorld();
    return c.matrixWorld.toArray();
  });
}

async function setStandardView(page: Page, view: 'iso' | 'top' | 'bottom' | 'front') {
  await page.evaluate((v) => window.__pv!.viewport.setView(v), view);
  await waitForIdle(page);
}

/** Clicks the projection of a world point (a real click: down and up at the same place). */
async function clickAt(page: Page, world: Vec3) {
  const p = await projectToScreen(page, world);
  await page.mouse.click(p.x, p.y);
}

async function tool(page: Page) {
  return page.evaluate(() => window.__pv!.store.getState().tool);
}

async function startMeasuring(page: Page, mode?: string) {
  await page.keyboard.press('m');
  await expect.poll(() => tool(page)).toBe('measure');
  if (mode) await panel(page).getByLabel('Mode').selectOption({ label: mode });
}

/** Number of points picked for the measurement in progress (dots under the pending group). */
async function pendingPoints(page: Page): Promise<number> {
  return page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-measure-pending')?.children.filter((c) => (c as { isMesh?: boolean }).isMesh).length ?? -1);
}

async function measurementGroups(page: Page): Promise<number> {
  return page.evaluate(() => {
    let n = 0;
    window.__pv!.viewport.overlay.traverse((o) => {
      if (o.name.startsWith('pv-measurement-')) n++;
    });
    return n;
  });
}

function mmValue(text: string): number {
  return Number(text.replace(/[^\d.-]/g, ''));
}

/** Labels drawn in the scene (createLabel), visible ones only. */
async function sceneLabels(page: Page): Promise<{ text: string; x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.pv-scene-label')]
      .filter((el) => el.offsetParent !== null && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent ?? '', x: r.x, y: r.y, width: r.width, height: r.height };
      }),
  );
}

type Rect = { text: string; x: number; y: number; width: number; height: number };

/**
 * The visible scene label with this text centred on the projection of `anchor` (labels are centred
 * on their anchor). Other features draw labels too (the dimension lines), so text alone is not enough.
 */
async function labelAt(page: Page, text: string, anchor: Vec3): Promise<Rect | undefined> {
  const p = await projectToScreen(page, anchor);
  return (await sceneLabels(page)).find((l) => l.text === text && Math.abs(l.x + l.width / 2 - p.x) <= 3 && Math.abs(l.y + l.height / 2 - p.y) <= 3);
}

/** The scene labels of the measure tool's finished measurements, found through their anchors. */
async function measurementLabels(page: Page): Promise<(Rect | undefined)[]> {
  const anchors = await page.evaluate(() => {
    const out: { text: string; anchor: [number, number, number] }[] = [];
    window.__pv!.viewport.overlay.traverse((o) => {
      if (o.name.startsWith('pv-measurement-')) out.push(o.userData.label as { text: string; anchor: [number, number, number] });
    });
    return out;
  });
  return Promise.all(anchors.map((a) => labelAt(page, a.text, a.anchor)));
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function addReference(page: Page, name: RegExp) {
  await page.getByRole('button', { name: 'Reference objects' }).click();
  await page.getByRole('menuitemcheckbox', { name }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitemcheckbox', { name })).toHaveCount(0);
}

/** The world box of a reference object's body, its position and the body's own size. */
async function referenceInfo(page: Page, kind: string) {
  return page.evaluate((k) => {
    const root = window.__pv!.viewport.overlay.getObjectByName(`pv-reference-${k}`);
    if (!root) return null;
    const body = root.getObjectByName('body') as unknown as { geometry: { boundingBox: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } } };
    const bb = body.geometry.boundingBox;
    return {
      position: root.position.toArray() as [number, number, number],
      size: [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z] as [number, number, number],
      min: [bb.min.x + root.position.x, bb.min.y + root.position.y, bb.min.z + root.position.z] as [number, number, number],
      max: [bb.max.x + root.position.x, bb.max.y + root.position.y, bb.max.z + root.position.z] as [number, number, number],
    };
  }, kind);
}

async function clipToViewport(page: Page) {
  const r = await viewportRect(page);
  return { x: Math.ceil(r.x), y: Math.ceil(r.y), width: Math.floor(r.width) - 1, height: Math.floor(r.height) - 1 };
}

async function captureViewport(page: Page): Promise<Buffer> {
  return page.screenshot({ animations: 'disabled', caret: 'hide', clip: await clipToViewport(page) });
}

/** Moves the mouse off the canvas so that hover highlighting does not change the image. */
async function mouseAway(page: Page) {
  await page.mouse.move(2, 2);
}

// --- Measure tool --------------------------------------------------------------------------------

test.describe('measure tool', () => {
  test('distance between base corners: 40 mm and 50 mm, with components', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    await startMeasuring(page);
    // Clicks land just inside the faces next to each corner; snapping takes them to the corner.
    await clickAt(page, [0.25, 0, 0.25]);
    await expect.poll(() => pendingPoints(page)).toBe(1);
    await clickAt(page, [39.75, 0, 0.25]);
    await expect(values(page)).toHaveText(['40 mm']);
    await clickAt(page, [0.25, 0, 0.25]);
    await clickAt(page, [40, 29.75, 0.25]);
    await expect(values(page)).toHaveText(['40 mm', '50 mm']);
    await expect(panel(page).locator('[role="listitem"]').nth(1)).toContainText('X 40 mm, Y 30 mm, Z 0 mm');
    await expect.poll(() => measurementGroups(page)).toBe(2);
    await mouseAway(page);
    await waitForIdle(page);
    const labels = await measurementLabels(page);
    expect(labels.map((l) => l?.text).sort()).toEqual(['40 mm', '50 mm']);
    expect(overlaps(labels[0]!, labels[1]!), 'the two distance labels do not overlap').toBe(false);
    // Nor do they cover other labels in the scene (the dimension lines, the grid numbers).
    const others = (await sceneLabels(page)).filter((l) => !labels.some((m) => m!.x === l.x && m!.y === l.y && m!.text === l.text));
    for (const m of labels) for (const o of others) expect(overlaps(m!, o), `"${m!.text}" covers "${o.text}"`).toBe(false);
    await screenshot(page, AREA, 'distance-two');
  });

  test('perpendicular distance from the base bottom face to the lid top face: 15 mm', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await startMeasuring(page, 'Perpendicular distance');
    await setStandardView(page, 'bottom');
    await clickAt(page, [20, 15, 0]);
    await expect.poll(() => pendingPoints(page)).toBe(1);
    await setStandardView(page, 'top');
    await clickAt(page, [27, 9, 15]);
    await expect(values(page)).toHaveText(['15 mm']);
    await setStandardView(page, 'front');
    await mouseAway(page);
    await waitForIdle(page);
    await screenshot(page, AREA, 'perpendicular');
  });

  test('diameter of the coin from three rim points: 24.26 mm', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await ensureThree(page);
    await addReference(page, /Coin/);
    const coin = (await referenceInfo(page, 'coin'))!;
    expect(coin).not.toBeNull();
    // Look straight down on the model and the coin together.
    await page.evaluate(() => {
      const THREE = window.__pvThree!;
      const vp = window.__pv!.viewport;
      vp.setView('top');
      const box = vp.getVisibleBox().clone();
      box.union(new THREE.Box3().setFromObject(vp.overlay.getObjectByName('pv-reference-coin')!));
      vp.fit(box);
    });
    await waitForIdle(page);
    await startMeasuring(page, 'Diameter');
    const r = 24.26 / 2;
    const [cx, cy] = coin.position;
    const top = coin.max[2];
    // Just inside the rim, so the click lands on the top face; snapping takes it to the rim.
    for (const deg of [20, 140, 260]) {
      const a = (deg * Math.PI) / 180;
      await clickAt(page, [cx + 0.99 * r * Math.cos(a), cy + 0.99 * r * Math.sin(a), top]);
    }
    await expect(values(page)).toHaveCount(1);
    const text = (await values(page).first().textContent())!;
    expect(Math.abs(mmValue(text) - 24.26), `panel reads ${text}`).toBeLessThanOrEqual(0.05);
    await mouseAway(page);
    await waitForIdle(page);
    await screenshot(page, AREA, 'diameter-coin');
  });

  test('angle at a base corner between two edges: 90°', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    await startMeasuring(page, 'Angle');
    await clickAt(page, [0.25, 0, 0.25]);
    await clickAt(page, [39.75, 0, 0.25]);
    await clickAt(page, [40, 29.75, 0.25]);
    await expect(values(page)).toHaveText(['90°']);
    await mouseAway(page);
    await waitForIdle(page);
    await screenshot(page, AREA, 'angle');
  });

  test('delete one measurement, then clear all', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    const labelsBefore = (await sceneLabels(page)).length;
    await startMeasuring(page);
    await clickAt(page, [0.25, 0, 0.25]);
    await clickAt(page, [39.75, 0, 0.25]);
    await clickAt(page, [0.25, 0, 0.25]);
    await clickAt(page, [40, 29.75, 0.25]);
    await clickAt(page, [39.75, 0, 0.25]);
    await clickAt(page, [40, 29.75, 0.25]);
    await expect(values(page)).toHaveText(['40 mm', '50 mm', '30 mm']);
    await panel(page).getByRole('button', { name: 'Delete measurement' }).nth(1).click();
    await expect(values(page)).toHaveText(['40 mm', '30 mm']);
    await expect.poll(() => measurementGroups(page)).toBe(2);
    await screenshot(page, AREA, 'delete-one');
    await panel(page).getByRole('button', { name: 'Clear all' }).click();
    await expect(values(page)).toHaveCount(0);
    await expect.poll(() => measurementGroups(page)).toBe(0);
    // Only other features' labels remain (the dimension lines draw their own).
    await expect.poll(async () => (await sceneLabels(page)).length).toBe(labelsBefore);
  });

  test('changing explode through the store clears measurements and shows the notice', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    await startMeasuring(page);
    await clickAt(page, [0.25, 0, 0.25]);
    await clickAt(page, [39.75, 0, 0.25]);
    await expect(values(page)).toHaveText(['40 mm']);
    await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 1 }));
    await expect(values(page)).toHaveCount(0);
    await expect(panel(page).getByRole('status')).toContainText('Measurements were cleared because the parts moved.');
    await expect.poll(() => measurementGroups(page)).toBe(0);
    await mouseAway(page);
    await waitForIdle(page);
    await screenshot(page, AREA, 'cleared-notice');
  });

  test('pointer ownership: no selection while measuring, drags orbit, toolbar order, Escape, then clicks select again', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    const tools = page.locator('[data-toolbar-slot="tools"] button');
    await expect(tools).toHaveCount(3);
    expect(await tools.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['Measure', 'Section', 'Reference objects']);

    await startMeasuring(page);
    const lid = await projectToScreen(page, [20, 15, 15]);
    await page.mouse.click(lid.x, lid.y);
    await expect.poll(() => pendingPoints(page)).toBe(1);
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBeNull();

    // A drag turns the camera and adds no point.
    const before = await cameraMatrix(page);
    await page.mouse.move(lid.x, lid.y);
    await page.mouse.down();
    await page.mouse.move(lid.x + 60, lid.y + 20, { steps: 5 });
    await page.mouse.move(lid.x + 150, lid.y + 40, { steps: 5 });
    await page.mouse.up();
    await waitForIdle(page);
    expect(await cameraMatrix(page)).not.toEqual(before);
    expect(await pendingPoints(page)).toBe(1);
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBeNull();

    await page.keyboard.press('Escape');
    await expect.poll(() => tool(page)).toBeNull();
    expect(await pendingPoints(page)).toBe(0);
    await setStandardView(page, 'iso');
    const lid2 = await projectToScreen(page, [20, 15, 15]);
    await page.mouse.click(lid2.x, lid2.y);
    await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().selected)).toBe('Lid');
    expect(await pendingPoints(page)).toBe(0);
  });

  test("setting tool to 'authoring' ends measuring cleanly", async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    await startMeasuring(page);
    const lid = await projectToScreen(page, [20, 15, 15]);
    await page.mouse.move(lid.x, lid.y);
    await expect.poll(() => page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-measure-marker')!.visible)).toBe(true);
    await page.mouse.click(lid.x, lid.y);
    await expect.poll(() => pendingPoints(page)).toBe(1);

    await page.evaluate(() => window.__pv!.store.getState().setTool('authoring'));
    await expect(page.getByRole('button', { name: 'Measure' })).toHaveAttribute('aria-pressed', 'false');
    expect(await pendingPoints(page)).toBe(0);
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-measure-marker')!.visible)).toBe(false);
    // No listener is left: moving and clicking add nothing.
    const base = await projectToScreen(page, [20, 0, 5]);
    await page.mouse.move(base.x, base.y);
    await page.mouse.click(base.x, base.y);
    await page.mouse.click(lid.x, lid.y);
    await page.waitForTimeout(200);
    expect(await pendingPoints(page)).toBe(0);
    expect(await measurementGroups(page)).toBe(0);
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-measure-marker')!.visible)).toBe(false);
    expect(await tool(page)).toBe('authoring');
  });
});

// --- Reference objects ---------------------------------------------------------------------------

test.describe('reference objects', () => {
  test('credit card and ruler: real sizes, beside the model, not in the visible box, draggable without orbiting', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    const boxBefore = await visibleBox(page);
    await addReference(page, /Credit card/);
    await addReference(page, /Ruler/);
    const card = (await referenceInfo(page, 'card'))!;
    const ruler = (await referenceInfo(page, 'ruler'))!;
    const close = (a: number[], b: number[], tol = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    expect(close(card.size, [85.6, 53.98, 0.76]), `card ${card.size}`).toBe(true);
    expect(close(ruler.size, [150, 25, 1]), `ruler ${ruler.size}`).toBe(true);
    expect(await visibleBox(page)).toEqual(boxBefore);
    // On the ground at the model's lowest point, in front of the model (-Y) with a 10 mm gap, centred
    // on it; the ruler has no room beside the card within reach of the model, so it starts a second row.
    const [bmin, bmax] = boxBefore!;
    const midX = (bmin[0] + bmax[0]) / 2;
    expect(card.min[2]).toBeCloseTo(0, 6);
    expect(card.max[1]).toBeCloseTo(bmin[1] - 10, 4);
    expect((card.min[0] + card.max[0]) / 2).toBeCloseTo(midX, 4);
    expect(ruler.max[1]).toBeCloseTo(card.min[1] - 10, 4);
    expect((ruler.min[0] + ruler.max[0]) / 2).toBeCloseTo(midX, 4);

    // Fit all frames them together with the model.
    await page.getByRole('button', { name: 'Reference objects' }).click();
    await page.getByRole('menuitem', { name: 'Fit all' }).click();
    await waitForIdle(page);
    await mouseAway(page);
    await waitForIdle(page);
    await screenshot(page, AREA, 'references');

    for (const kind of ['card', 'ruler']) {
      const info = (await referenceInfo(page, kind))!;
      const before = await cameraMatrix(page);
      const centre = await projectToScreen(page, [info.position[0], info.position[1], info.max[2]]);
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      await page.mouse.move(centre.x + 20, centre.y + 10, { steps: 4 });
      await page.mouse.move(centre.x + 40, centre.y + 25, { steps: 4 });
      await page.mouse.up();
      await waitForIdle(page);
      const after = (await referenceInfo(page, kind))!;
      expect(Math.hypot(after.position[0] - info.position[0], after.position[1] - info.position[1]), `${kind} moved`).toBeGreaterThan(2);
      expect(after.position[2]).toBeCloseTo(info.position[2], 9);
      expect(await cameraMatrix(page), `dragging the ${kind} does not orbit`).toEqual(before);
      expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBeNull();
    }
    // Orbit is back after the drag.
    const rect = await viewportRect(page);
    const before = await cameraMatrix(page);
    await page.mouse.move(rect.x + rect.width - 80, rect.y + 80);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width - 20, rect.y + 120, { steps: 5 });
    await page.mouse.up();
    await waitForIdle(page);
    expect(await cameraMatrix(page)).not.toEqual(before);
    await screenshot(page, AREA, 'references-dragged');
  });

  test('the menu works with no model open, placing objects around the origin', async ({ page }) => {
    await page.goto('#/');
    await page.waitForFunction(() => window.__pv !== undefined);
    await addReference(page, /AA battery/);
    const battery = (await referenceInfo(page, 'battery'))!;
    expect(battery.size.map((v) => +v.toFixed(3))).toEqual([14.5, 14.5, 50.5]);
    expect(battery.min[2]).toBeCloseTo(0, 6);
    expect(battery.max[1]).toBeCloseTo(-10, 4);
    expect((battery.min[0] + battery.max[0]) / 2).toBeCloseTo(0, 4);
    await page.getByRole('button', { name: 'Reference objects' }).click();
    await page.getByRole('menuitem', { name: 'Fit all' }).click();
    await waitForIdle(page);
    await screenshot(page, AREA, 'references-no-model');
  });
});

/** Every scene label of the reference objects (names, ruler numbers) and each object's screen box. */
async function referenceLayout(page: Page) {
  const names = ['Credit card', 'AA battery', 'Coin', 'Ruler'];
  const labels = await sceneLabels(page);
  const objects = await page.evaluate(() => {
    const out: { kind: string; x0: number; y0: number; x1: number; y1: number; axis: [{ x: number; y: number }, { x: number; y: number }] }[] = [];
    const vp = window.__pv!.viewport;
    vp.overlay.updateMatrixWorld(true);
    for (const root of vp.overlay.children) {
      const kind = root.userData.pvReference as string | undefined;
      if (!kind) continue;
      const body = root.getObjectByName('body') as unknown as { geometry: { boundingBox: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } } };
      const bb = body.geometry.boundingBox;
      const at = (x: number) => vp.project(root.position.clone().set(root.position.x + x, root.position.y, root.position.z + bb.max.z));
      const r = { kind, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, axis: [at(bb.min.x), at(bb.max.x)] as [{ x: number; y: number }, { x: number; y: number }] };
      for (const x of [bb.min.x, bb.max.x])
        for (const y of [bb.min.y, bb.max.y])
          for (const z of [bb.min.z, bb.max.z]) {
            const p = vp.project(root.position.clone().set(x + root.position.x, y + root.position.y, z + root.position.z));
            r.x0 = Math.min(r.x0, p.x);
            r.y0 = Math.min(r.y0, p.y);
            r.x1 = Math.max(r.x1, p.x);
            r.y1 = Math.max(r.y1, p.y);
          }
      out.push(r);
    }
    return out;
  });
  // Ruler numbers lie along the ruler's centre line; other number labels (the grid's axis numbers)
  // are not ours.
  const ruler = objects.find((o) => o.kind === 'ruler');
  const onRuler = (l: { x: number; y: number; width: number; height: number }) => {
    if (!ruler) return false;
    const [a, b] = ruler.axis;
    const px = l.x + l.width / 2 - a.x;
    const py = l.y + l.height / 2 - a.y;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
    return Math.hypot(px - t * dx, py - t * dy) <= 30;
  };
  return { names: labels.filter((l) => names.includes(l.text)), numbers: labels.filter((l) => /^\d+$/.test(l.text) && onRuler(l)), objects };
}

/** `all`: every name must be on screen (after Fit all); otherwise only the names on screen are checked. */
async function expectReadableReferenceLabels(page: Page, all = true) {
  const { names, numbers, objects } = await referenceLayout(page);
  if (all) expect(names.map((n) => n.text).sort()).toEqual(['AA battery', 'Coin', 'Credit card', 'Ruler']);
  else expect(names.length).toBeGreaterThan(0);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) expect(overlaps(names[i], names[j]), `"${names[i].text}" and "${names[j].text}" overlap`).toBe(false);
  for (const n of names) for (const k of numbers) expect(overlaps(n, k), `"${n.text}" covers ruler number ${k.text}`).toBe(false);
  const kindOf: Record<string, string> = { 'Credit card': 'card', 'AA battery': 'battery', Coin: 'coin', Ruler: 'ruler' };
  for (const n of names) {
    const own = objects.find((o) => o.kind === kindOf[n.text])!;
    expect(overlaps(n, { x: own.x0, y: own.y0, width: own.x1 - own.x0, height: own.y1 - own.y0 }), `"${n.text}" covers its object`).toBe(false);
  }
}

test.describe('reference object labels', () => {
  test('all four objects next to a model: names only, no label covers another or its own object', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    for (const name of [/Credit card/, /AA battery/, /Coin/, /Ruler/]) await addReference(page, name);
    await mouseAway(page);
    await waitForIdle(page);
    // Adding an object frames it with the model.
    await screenshot(page, AREA, 'references-all-default');
    await expectReadableReferenceLabels(page);
    await page.getByRole('button', { name: 'Reference objects' }).click();
    await page.getByRole('menuitem', { name: 'Fit all' }).click();
    await mouseAway(page);
    await waitForIdle(page);
    await expectReadableReferenceLabels(page);
    await screenshot(page, AREA, 'references-all-fit');
  });

  test('all four objects next to a CAD model @server', async ({ page, request }) => {
    test.setTimeout(300_000);
    const opened = await request.post('api/open', { data: { path: builtFiles().cad } });
    expect(opened.status()).toBe(200);
    const { id } = (await opened.json()) as { id: string };
    await openApp(page, `#/m/${encodeURIComponent(id)}`);
    await page.evaluate(() => window.__pv!.whenReady());
    for (const name of [/Credit card/, /AA battery/, /Coin/, /Ruler/]) await addReference(page, name);
    await mouseAway(page);
    await waitForIdle(page, 300, 60_000);
    await screenshot(page, AREA, 'references-cad');
    await expectReadableReferenceLabels(page);
    await page.getByRole('button', { name: 'Reference objects' }).click();
    await page.getByRole('menuitem', { name: 'Fit all' }).click();
    await mouseAway(page);
    await waitForIdle(page, 300, 60_000);
    await screenshot(page, AREA, 'references-cad-fit');
    await expectReadableReferenceLabels(page);
    await page.keyboard.press('7');
    await page.keyboard.press('5');
    await mouseAway(page);
    await waitForIdle(page, 300, 60_000);
    const rect = await viewportRect(page);
    const shot = await capture(page);
    const grid: { x: number; y: number }[] = [];
    for (let i = 1; i < 16; i++) for (let j = 1; j < 10; j++) grid.push({ x: rect.x + (rect.width * i) / 16, y: rect.y + (rect.height * j) / 10 });
    const dark = (await pixelsAt(page, shot, grid)).filter((c) => brightness(c) < 70).length / grid.length;
    expect(dark).toBeLessThan(0.3);
    await screenshot(page, AREA, 'references-cad-top-ortho');
  });
});

// --- Views and scale bar -------------------------------------------------------------------------

test.describe('views', () => {
  test('top view in orthographic: 40 to 30 on screen, scale bar length matches mmPerPixel', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.getByRole('button', { name: 'Views' }).click();
    await page.getByRole('menuitem', { name: 'Top' }).click();
    await page.getByRole('button', { name: 'Orthographic projection' }).click();
    await expect(page.getByRole('button', { name: 'Orthographic projection' })).toHaveAttribute('aria-pressed', 'true');
    await mouseAway(page);
    await waitForIdle(page);
    expect(await page.evaluate(() => window.__pv!.viewport.getProjection())).toBe('orthographic');
    const o = await projectToScreen(page, [0, 0, 15]);
    const x = await projectToScreen(page, [40, 0, 15]);
    const y = await projectToScreen(page, [0, 30, 15]);
    const ratio = Math.hypot(x.x - o.x, x.y - o.y) / Math.hypot(y.x - o.x, y.y - o.y);
    expect(Math.abs(ratio / (40 / 30) - 1), `on-screen ratio ${ratio}`).toBeLessThanOrEqual(0.01);

    const bar = await page.evaluate(() => {
      const g = window.__pv!.viewport.overlay.getObjectByName('pv-scale-bar')!;
      return { visible: g.visible, ...(g.userData as { lengthMm: number; start: number[]; end: number[]; labelAnchor: number[] }), mmpp: window.__pv!.viewport.mmPerPixel()! };
    });
    expect(bar.visible).toBe(true);
    const a = await projectToScreen(page, bar.start as Vec3);
    const b = await projectToScreen(page, bar.end as Vec3);
    const px = Math.hypot(b.x - a.x, b.y - a.y);
    expect(Math.abs((px * bar.mmpp) / bar.lengthMm - 1), `${px} px x ${bar.mmpp} mm/px vs ${bar.lengthMm} mm`).toBeLessThanOrEqual(0.02);
    const rect = await viewportRect(page);
    expect(a.x).toBeGreaterThan(rect.x);
    expect(b.x).toBeLessThan(rect.x + rect.width);
    expect(a.y).toBeLessThan(rect.y + rect.height);
    // The label states the same length, and the bar is drawn where it is said to be.
    const label = await labelAt(page, `${bar.lengthMm} mm`, bar.labelAnchor as Vec3);
    expect(label, `a visible label "${bar.lengthMm} mm"`).toBeDefined();
    const shot = await screenshot(page, AREA, 'top-orthographic');
    const [onBar, offBar] = await pixelsAt(page, shot, [
      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 14 },
    ]);
    expect(brightness(onBar), 'the bar is dark').toBeLessThan(brightness(offBar) - 80);

    // Back to perspective: no scale bar.
    await page.keyboard.press('5');
    await waitForIdle(page);
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-scale-bar')!.visible)).toBe(false);
    expect(await labelAt(page, `${bar.lengthMm} mm`, bar.labelAnchor as Vec3)).toBeUndefined();
  });

  test('shortcuts 7 then 5 give the same camera as the menu Top and the Orthographic toggle', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    const camera = () =>
      page.evaluate(() => {
        const vp = window.__pv!.viewport;
        const c = vp.camera;
        c.updateMatrixWorld();
        return { projection: vp.getProjection(), world: c.matrixWorld.toArray(), proj: c.projectionMatrix.toArray(), mmpp: vp.mmPerPixel() };
      });
    await page.keyboard.press('7');
    await page.keyboard.press('5');
    await waitForIdle(page);
    const byKeys = await camera();
    expect(byKeys.projection).toBe('orthographic');

    await page.keyboard.press('5');
    await page.keyboard.press('0');
    await waitForIdle(page);
    expect((await camera()).projection).toBe('perspective');

    await page.getByRole('button', { name: 'Views' }).click();
    await page.getByRole('menuitem', { name: 'Top' }).click();
    await page.getByRole('button', { name: 'Orthographic projection' }).click();
    await waitForIdle(page);
    const byMenu = await camera();
    expect(byMenu.projection).toBe('orthographic');
    byKeys.world.forEach((v, i) => expect(byMenu.world[i], `world element ${i}`).toBeCloseTo(v, 6));
    byKeys.proj.forEach((v, i) => expect(byMenu.proj[i], `projection element ${i}`).toBeCloseTo(v, 6));
    expect(byMenu.mmpp).toBeCloseTo(byKeys.mmpp!, 9);
  });
});

test.describe('projection change', () => {
  test('switching to orthographic never covers the view with a dark fill, with or without reference objects', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    for (const withReferences of [false, true]) {
      if (withReferences) {
        await addReference(page, /Credit card/);
        await addReference(page, /Ruler/);
      }
      await page.keyboard.press('0');
      await mouseAway(page);
      await waitForIdle(page);
      if ((await page.evaluate(() => window.__pv!.viewport.getProjection())) === 'orthographic') {
        await page.keyboard.press('5');
        await waitForIdle(page);
      }
      await page.keyboard.press('7');
      await waitForIdle(page);
      const rect = await viewportRect(page);
      const grid: { x: number; y: number }[] = [];
      for (let i = 1; i < 16; i++) for (let j = 1; j < 10; j++) grid.push({ x: rect.x + (rect.width * i) / 16, y: rect.y + (rect.height * j) / 10 });
      await page.keyboard.press('5');
      const start = Date.now();
      let samples = 0;
      // Sample through the move and after it: from the key press until the viewport is idle, and at least 1.5 s.
      for (;;) {
        const shot = await capture(page);
        const colours = await pixelsAt(page, shot, grid);
        const dark = colours.filter((c) => brightness(c) < 70).length / colours.length;
        samples++;
        expect(dark, `dark share of the viewport ${Date.now() - start} ms after pressing 5${withReferences ? ', with reference objects' : ''}`).toBeLessThan(0.3);
        if (Date.now() - start > 1500 && (await countFrames(page, 300)) === 0) break;
        if (Date.now() - start > 15_000) throw new Error('The viewport kept rendering after the projection change.');
      }
      expect(samples).toBeGreaterThan(3);
      expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-scale-bar')!.visible)).toBe(true);
    }
    await screenshot(page, AREA, 'orthographic-with-references');
  });
});

// --- Section plane -------------------------------------------------------------------------------

test.describe('section', () => {
  test('section on X at 20 mm removes one half; Flip swaps; off restores the image exactly', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await setStandardView(page, 'iso');
    await mouseAway(page);
    await waitForIdle(page);
    const removed = await projectToScreen(page, [30, 15, 15]);
    const kept = await projectToScreen(page, [10, 15, 15]);
    const before = await capture(page);
    const beforeViewport = await captureViewport(page);
    const local = (p: { x: number; y: number }) => p;

    await page.keyboard.press('x');
    const section = page.locator('section[aria-label="Section"]');
    await expect(section).toBeVisible();
    expect(await tool(page), 'the section plane never takes the tool').toBeNull();
    await section.getByLabel('Axis').selectOption('x');
    const field = section.getByRole('spinbutton', { name: 'Position in mm' });
    await field.fill('20');
    await field.press('Enter');
    await expect(field).toHaveValue('20');
    await mouseAway(page);
    await waitForIdle(page);
    const cut = await screenshot(page, AREA, 'section-x20');
    const [bRemoved, bKept] = await pixelsAt(page, before, [local(removed), local(kept)]);
    const [cRemoved, cKept] = await pixelsAt(page, cut, [local(removed), local(kept)]);
    expect(colorDistance(bRemoved, cRemoved), 'the removed half changes').toBeGreaterThan(20);
    expect(colorDistance(bKept, cKept), 'the kept half does not').toBeLessThanOrEqual(2);

    await section.getByRole('button', { name: 'Flip' }).click();
    await mouseAway(page);
    await waitForIdle(page);
    const flipped = await screenshot(page, AREA, 'section-x20-flipped');
    const [fRemoved, fKept] = await pixelsAt(page, flipped, [local(removed), local(kept)]);
    expect(colorDistance(bRemoved, fRemoved), 'after Flip the first half is back').toBeLessThanOrEqual(2);
    expect(colorDistance(bKept, fKept), 'after Flip the other half is removed').toBeGreaterThan(20);

    await page.getByRole('button', { name: 'Section' }).click();
    await expect(section).toHaveCount(0);
    await mouseAway(page);
    await waitForIdle(page);
    expect(await diffPixels(page, beforeViewport, await captureViewport(page))).toBe(0);
    expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('pv-section-outline') ?? null)).toBeNull();
  });

  test('the slider range follows the visible parts and clamps the position', async ({ page }) => {
    await openModel(page, 'fixture-two-boxes');
    await page.keyboard.press('x');
    const section = page.locator('section[aria-label="Section"]');
    await section.getByLabel('Axis').selectOption('z');
    const slider = section.getByRole('slider', { name: 'Position' });
    await expect(slider).toHaveAttribute('max', '15');
    await expect(slider).toHaveAttribute('min', '0');
    const field = section.getByRole('spinbutton', { name: 'Position in mm' });
    await field.fill('14');
    await field.press('Enter');
    await expect(field).toHaveValue('14');
    await page.evaluate(() => window.__pv!.store.getState().setHidden('Lid', true));
    await expect(slider).toHaveAttribute('max', '10');
    await expect(field).toHaveValue('10');
    await page.evaluate(() => window.__pv!.store.getState().setHidden('Lid', false));
    await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 1 }));
    await expect(slider).toHaveAttribute('max', '40');
  });
});

// --- Rendering on demand -------------------------------------------------------------------------

test('with every tool off and the page idle, no frame is rendered', async ({ page }) => {
  await openModel(page, 'fixture-two-boxes');
  await mouseAway(page);
  await waitForIdle(page);
  expect(await countFrames(page, 1000)).toBe(0);

  // The scale bar, the ruler's numbers, the section outline and finished measurements keep idle idle too.
  await page.keyboard.press('5');
  await addReference(page, /Ruler/);
  await page.keyboard.press('x');
  await page.keyboard.press('7');
  await mouseAway(page);
  await waitForIdle(page);
  expect(await countFrames(page, 1000)).toBe(0);
  await page.keyboard.press('x');
  await page.keyboard.press('5');
  await mouseAway(page);
  await waitForIdle(page);
  expect(await countFrames(page, 1000)).toBe(0);
});
