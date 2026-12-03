// Assembly authoring (agent G), end to end on fixture-two-boxes. Untagged tests run in the `static`
// project (read-only fixtures), `@mock` tests on the API mock, `@server` tests on the real server
// after the merge. Screenshots go to test-results/authoring/.

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { checkAssemblySchema } from '../../shared/schemas';
import { resolvePoses } from '../../shared/poses';
import type { Assembly, Model } from '../../shared/types';
import { REPO_ROOT, countFrames, openApp, openModel, partMatrix, partTranslation, projectToScreen, screenshot, waitForIdle } from './support/helpers';
import { test as mockTest } from './support/mockFixture';
import { builtFiles } from './support/built';

const AREA = 'authoring';
const MODEL = 'fixture-two-boxes';

// --- Helpers ------------------------------------------------------------------------------------

/** The authoring panel slot: other features' panels (parts, steps) have lists and buttons with the same names. */
function ap(page: Page) {
  return page.locator('[data-panel-slot="authoring"]');
}

async function enterEdit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Edit assembly' }).click();
  await expect(page.getByRole('region', { name: 'Edit assembly' })).toBeVisible();
}

async function chooseTarget(page: Page, label: 'Parts' | 'Placements' | 'States' | 'Steps' | 'Explode'): Promise<void> {
  await ap(page).getByLabel('Edit', { exact: true }).selectOption({ label });
}

async function effective(page: Page): Promise<Assembly | null> {
  return page.evaluate(() => window.__pv!.store.getState().effectiveAssembly());
}

async function override(page: Page): Promise<Assembly | null> {
  return page.evaluate(() => window.__pv!.store.getState().assemblyOverride);
}

async function setView(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate((p) => window.__pv!.store.getState().setViewState({ stateId: 'assembled', explode: 0, step: null, stateBlend: undefined, ...p }), patch);
}

async function fillNumber(page: Page, label: string, value: number): Promise<void> {
  const field = ap(page).getByLabel(label, { exact: true });
  await field.fill(String(value));
  await field.press('Enter');
}

/**
 * A point on the gizmo's translate arrow for `axis` (positive side), in world coordinates, or null when
 * there is no gizmo. TransformControls bakes each picker's offset into its geometry and scales the
 * handle with the camera distance, so the arrow's picker spans 0 to 0.6 times that scale along the axis.
 */
async function gizmoHandle(page: Page, axis: 'X' | 'Y' | 'Z'): Promise<[number, number, number] | null> {
  return page.evaluate((ax) => {
    const root = window.__pv!.viewport.overlay.getObjectByName('authoring-gizmo');
    if (!root || !root.visible) return null;
    root.updateMatrixWorld(true);
    const gizmo = root.children.find((c) => (c as unknown as { picker?: unknown }).picker) as unknown as { picker: Record<string, { children: { name: string; matrixWorld: { elements: number[] } }[] }> } | undefined;
    const picker = gizmo?.picker.translate.children.find((c) => c.name === ax);
    if (!picker) return null;
    const e = picker.matrixWorld.elements;
    const scale = Math.hypot(e[0], e[1], e[2]);
    const i = 'XYZ'.indexOf(ax);
    const p = [e[12], e[13], e[14]];
    p[i] += 0.45 * scale;
    return p as [number, number, number];
  }, axis);
}

async function gizmoShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const root = window.__pv!.viewport.overlay.getObjectByName('authoring-gizmo');
    return Boolean(root && root.visible && root.parent);
  });
}

function expectClose(actual: number[], expected: number[], tol = 1e-4) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(Math.abs(actual[i] - expected[i]), `component ${i}: [${actual}] vs [${expected}]`).toBeLessThanOrEqual(tol);
}

function rotationX(deg: number): number[] {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return [1, 0, 0, 0, c, s, 0, -s, c];
}

function upper3x3(m: number[]): number[] {
  return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
}

/** Elements of the authoring panel that reach past its right edge (more than half a pixel). */
async function overflowing(page: Page): Promise<string[]> {
  return ap(page).evaluate((panel) => {
    const edge = panel.getBoundingClientRect().right + 0.5;
    const out: string[] = [];
    for (const el of Array.from(panel.querySelectorAll<HTMLElement>('*'))) {
      if (el.closest('.pv-visually-hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > edge) out.push(`${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? '').slice(0, 40)}" right ${Math.round(r.right)} > ${Math.round(edge)}`);
    }
    if (panel.scrollWidth > panel.clientWidth + 0.5) out.push(`panel scrollWidth ${panel.scrollWidth} > ${panel.clientWidth}`);
    return out;
  });
}

async function openTwoBoxes(page: Page): Promise<void> {
  await openModel(page, MODEL);
  await waitForIdle(page);
}

// --- Static project -----------------------------------------------------------------------------

test.describe('authoring', () => {
  test('1. placements: Move by Z + 5 moves the lid; undo restores; redo reapplies', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    expect(await page.evaluate(() => window.__pv!.store.getState().selected)).toBe('Lid');
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 0]);

    await fillNumber(page, 'Move by Z', 5);
    await ap(page).getByRole('button', { name: 'Move', exact: true }).click();
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 5]);
    expect((await override(page))?.placements?.Lid).toEqual({ translate: [0, 0, 5] });
    await expect(ap(page).getByText('Unsaved changes')).toBeVisible();
    // The "Move by" fields go back to 0 after the move, so Move is off until a new amount is typed.
    for (const axis of ['X', 'Y', 'Z']) await expect(ap(page).getByLabel(`Move by ${axis}`, { exact: true })).toHaveValue(/^0(\.0+)?$/);
    await expect(ap(page).getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
    await waitForIdle(page);
    await screenshot(page, AREA, '01-moved-lid');

    await ap(page).getByRole('button', { name: 'Undo' }).click();
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 0]);
    expect((await override(page))?.placements).toBeUndefined();
    await ap(page).getByRole('button', { name: 'Redo' }).click();
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 5]);

    // The keyboard shortcuts do the same (focus outside the text fields).
    await page.locator('.pv-viewport').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 0]);
    await page.keyboard.press('Control+y');
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 5]);
  });

  test('2. dragging the gizmo X arrow with a 1 mm increment gives an integer X placement', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    await ap(page).getByLabel('Move increment').selectOption('1');
    await waitForIdle(page);
    expect(await gizmoShown(page)).toBe(true);
    // The gizmo's huge invisible drag plane must not push the core's near plane past the model.
    const clip = await page.evaluate(() => {
      const cam = window.__pv!.viewport.camera as unknown as { near: number; position: { length(): number } };
      return { near: cam.near, distance: cam.position.length() };
    });
    expect(clip.near, 'near plane in front of the model').toBeLessThan(clip.distance);
    await screenshot(page, AREA, '02-gizmo-before-drag');

    const handle = (await gizmoHandle(page, 'X'))!;
    expect(handle).not.toBeNull();
    const start = await projectToScreen(page, handle);
    const ahead = await projectToScreen(page, [handle[0] + 10, handle[1], handle[2]]);
    const len = Math.hypot(ahead.x - start.x, ahead.y - start.y);
    const dir = { x: (ahead.x - start.x) / len, y: (ahead.y - start.y) / len };

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + dir.x * 7.3 * i, start.y + dir.y * 7.3 * i);
    await screenshot(page, AREA, '02-gizmo-dragging');
    await page.mouse.up();

    const placement = (await override(page))?.placements?.Lid as { translate: number[] } | undefined;
    expect(placement, 'the drag wrote a placement').toBeDefined();
    expect('translate' in placement!).toBe(true);
    const x = placement!.translate[0];
    expect(Math.abs(x)).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(x), `placement X ${x} is an integer`).toBe(true);
    expect(placement!.translate[1]).toBe(0);
    expect(placement!.translate[2]).toBe(0);
    expectClose((await partTranslation(page, 'Lid'))!, [x, 0, 0]);
    // The drag was one undo entry, and the camera did not orbit during it.
    await ap(page).getByRole('button', { name: 'Undo' }).click();
    expect((await override(page))?.placements).toBeUndefined();
    await waitForIdle(page);
    await screenshot(page, AREA, '02-gizmo-after-undo');
  });

  test('3. parts: marking Lid as reference makes it translucent and tags it; unmarking restores', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    const row = page.locator('[data-part-flags="Lid"]');
    const opacity = () =>
      page.evaluate(() => {
        const m = window.__pv!.viewport.getPart('Lid')!.mesh.material as unknown as { opacity: number; transparent: boolean };
        return m.transparent ? m.opacity : 1;
      });
    expect(await opacity()).toBe(1);
    await row.getByLabel('Reference').check();
    expect((await effective(page))?.reference_parts).toEqual(['Lid']);
    expect(await opacity()).toBeLessThan(0.5);
    await expect(row.getByText('reference', { exact: true })).toBeVisible();
    await waitForIdle(page);
    await screenshot(page, AREA, '03-lid-reference');

    await row.getByLabel('Reference').uncheck();
    expect((await effective(page))?.reference_parts).toBeUndefined();
    expect(await opacity()).toBe(1);
    await expect(row.getByText('reference', { exact: true })).toHaveCount(0);

    await row.getByLabel('Hidden at start').check();
    expect((await effective(page))?.hidden_parts).toEqual(['Lid']);
  });

  test('4. states: "Tilted" with Lid rotated 30 degrees about X is a matrix pose that the resolver applies', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'States');
    await ap(page).getByLabel('New state').fill('Tilted');
    await ap(page).getByRole('button', { name: 'Create' }).click();
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    await fillNumber(page, 'Rotation X', 30);

    const a = (await effective(page))!;
    const state = a.states!.find((s) => s.id === 'tilted')!;
    expect(state, 'the state exists with a slug id').toBeDefined();
    expect(state.label).toBe('Tilted');
    expect('matrix' in state.poses.Lid).toBe(true);
    // The rest of the assembly is untouched.
    expect(a.states!.map((s) => s.id)).toEqual(['open', 'tilted']);

    await setView(page, { stateId: 'assembled' });
    expectClose(upper3x3((await partMatrix(page, 'Lid'))!), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    await setView(page, { stateId: 'tilted' });
    expectClose(upper3x3((await partMatrix(page, 'Lid'))!), rotationX(30));
    // Base has no pose in the state.
    expectClose(upper3x3((await partMatrix(page, 'Base'))!), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    await waitForIdle(page);
    await screenshot(page, AREA, '04-state-tilted');
  });

  test('5. steps: Base cannot join a second step; step 2 at distance 50 starts 50 mm above its seat', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Steps');
    await ap(page).getByRole('button', { name: 'Add step' }).click();
    expect((await effective(page))!.steps!.length).toBe(3);
    await page.evaluate(() => window.__pv!.store.getState().setSelected('Base'));
    await ap(page).getByRole('button', { name: 'Add Base' }).click();
    const notice = ap(page).getByText('"Base" is already in step 1 "Place the base"');
    await expect(notice).toBeVisible();
    expect((await effective(page))!.steps![2].parts).toEqual([]);
    await screenshot(page, AREA, '05-refused');

    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^2\. Put the lid on/ }).click();
    expect(await page.evaluate(() => window.__pv!.store.getState().view.step)).toEqual({ index: 1, progress: 0 });
    await fillNumber(page, 'Approach distance', 50);
    expect((await effective(page))!.steps![1].approach!.distance).toBe(50);
    expectClose((await partTranslation(page, 'Lid'))!, [0, 0, 50]);
    await page.evaluate(() => window.__pv!.viewport.fit(window.__pv!.viewport.getVisibleBox()));
    await waitForIdle(page);
    await screenshot(page, AREA, '05-step2-distance-50');
  });

  test('6. steps: reorder and delete; effectiveAssembly().steps follows', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Steps');
    const titles = async () => (await effective(page))!.steps!.map((s) => s.title);
    expect(await titles()).toEqual(['Place the base', 'Put the lid on']);
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^2\. / }).click();
    await ap(page).getByRole('button', { name: 'Move step up' }).click();
    expect(await titles()).toEqual(['Put the lid on', 'Place the base']);
    await expect(ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^1\. Put the lid on/ })).toHaveAttribute('aria-pressed', 'true');
    await ap(page).getByRole('button', { name: 'Duplicate step' }).click();
    expect(await titles()).toEqual(['Put the lid on', 'Put the lid on (copy)', 'Place the base']);
    expect((await effective(page))!.steps![1].parts).toEqual([]);
    await ap(page).getByRole('button', { name: 'Delete step' }).click();
    expect(await titles()).toEqual(['Put the lid on', 'Place the base']);
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^2\. Place the base/ }).click();
    await ap(page).getByRole('button', { name: 'Delete step' }).click();
    expect(await titles()).toEqual(['Put the lid on']);
    await waitForIdle(page);
    await screenshot(page, AREA, '06-steps-reordered-deleted');
  });

  test('7. explode: declared row for Lid, step fallback for Base; adding and removing a Base row', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Explode');
    const lid = page.locator('[data-explode-row="Lid"]');
    const base = page.locator('[data-explode-row="Base"]');
    await expect(lid).toHaveAttribute('data-explode-source', 'explicit');
    await expect(lid.getByLabel('Distance')).toHaveValue('25');
    await expect(base).toHaveAttribute('data-explode-source', 'step');
    await expect(base.getByText('From step 1 "Place the base": -Z, 20 mm')).toBeVisible();
    await screenshot(page, AREA, '07-explode-fallback');

    await base.getByRole('button', { name: 'Add row' }).click();
    await expect(base).toHaveAttribute('data-explode-source', 'explicit');
    await expect(base.getByText(/^From step/)).toHaveCount(0);
    expect((await effective(page))!.explode!.Base).toEqual({ direction: [0, 0, -1], distance: 20 });
    await base.getByLabel('Distance').fill('35');
    await base.getByLabel('Distance').press('Enter');
    expect((await effective(page))!.explode!.Base.distance).toBe(35);
    await setView(page, { explode: 1 });
    expectClose((await partTranslation(page, 'Base'))!, [0, 0, -35]);
    await screenshot(page, AREA, '07-explode-row-added');

    await base.getByRole('button', { name: 'Remove explode row of Base' }).click();
    await expect(base).toHaveAttribute('data-explode-source', 'step');
    await expect(base.getByText('From step 1 "Place the base": -Z, 20 mm')).toBeVisible();
    expect((await effective(page))!.explode!.Base).toBeUndefined();
  });

  test('8. download in static mode: valid assembly JSON with the edits', async ({ page }) => {
    await openTwoBoxes(page);
    await expect(ap(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await enterEdit(page);
    await expect(ap(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await page.locator('[data-part-flags="Lid"]').getByLabel('Reference').check();
    await chooseTarget(page, 'Steps');
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^1\. / }).click();
    await ap(page).getByRole('button', { name: 'Delete step' }).click();

    const [download] = await Promise.all([page.waitForEvent('download'), ap(page).getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toBe('fixture-two-boxes.assembly.json');
    const dir = join(REPO_ROOT, 'test-results', AREA);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'download-static.assembly.json');
    await download.saveAs(file);
    const data = JSON.parse(readFileSync(file, 'utf8')) as Assembly;
    expect(checkAssemblySchema(data)).toEqual([]);
    expect(data.reference_parts).toEqual(['Lid']);
    expect(data.steps!.map((s) => s.title)).toEqual(['Put the lid on']);
    expect(data.states![0].id).toBe('open');
    expect(data).toEqual(JSON.parse(JSON.stringify(await effective(page))));
    await screenshot(page, AREA, '08-download');
  });

  test('8b. an empty draft downloads as {"schema_version": 1}', async ({ page }) => {
    await openModel(page, 'fixture-extras');
    await enterEdit(page);
    // Clear everything fixture-extras declares.
    await page.locator('[data-part-flags="Pad"]').getByLabel('Reference').uncheck();
    await page.locator('[data-part-flags="Coupon"]').getByLabel('Hidden at start').uncheck();
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Peg', exact: true }).click();
    await ap(page).getByRole('button', { name: 'Clear placement' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), ap(page).getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toBe('fixture-extras.assembly.json');
    const file = join(REPO_ROOT, 'test-results', AREA, 'download-empty.assembly.json');
    await download.saveAs(file);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ schema_version: 1 });
  });

  test('9. leaving edit mode with unsaved changes asks; Discard restores the original assembly', async ({ page }) => {
    await openTwoBoxes(page);
    const original = await effective(page);
    await enterEdit(page);
    await page.locator('[data-part-flags="Base"]').getByLabel('Reference').check();
    await page.getByRole('button', { name: 'Edit assembly' }).click();
    const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await expect(dialog).toBeVisible();
    await screenshot(page, AREA, '09-leave-prompt');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toBeVisible();
    expect((await effective(page))?.reference_parts).toEqual(['Base']);

    await page.getByRole('button', { name: 'Edit assembly' }).click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toHaveCount(0);
    expect(await override(page)).toBeNull();
    expect(await effective(page)).toEqual(original);
  });

  test('9b. navigating to another model with unsaved changes asks first', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await page.locator('[data-part-flags="Base"]').getByLabel('Reference').check();
    await page.evaluate(() => {
      window.location.hash = '#/m/fixture-extras';
    });
    const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe('#/m/fixture-two-boxes');
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe(MODEL);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await effective(page))?.reference_parts).toEqual(['Base']);

    await page.evaluate(() => {
      window.location.hash = '#/m/fixture-extras';
    });
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await page.evaluate(() => window.__pv!.whenReady());
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-extras');
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toHaveCount(0);
    expect(await override(page)).toBeNull();
  });

  test('9c. confirmLeave() from another feature: Stay keeps the draft, Discard ends the session', async ({ page }) => {
    await openTwoBoxes(page);
    // The app's own leave-guard registry, from the dev server's module graph (the instance the app uses).
    const startLeave = () =>
      page.evaluate((url) => {
        const w = window as unknown as { __leave?: Promise<boolean> };
        w.__leave = import(/* @vite-ignore */ url).then((m: typeof import('../src/contract/leave')) => m.confirmLeave());
      }, '/src/contract/leave.ts');
    const answer = () => page.evaluate(() => (window as unknown as { __leave: Promise<boolean> }).__leave);

    // Clean: true at once, no dialog.
    await enterEdit(page);
    await startLeave();
    expect(await answer()).toBe(true);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.locator('[data-part-flags="Base"]').getByLabel('Reference').check();
    const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await startLeave();
    await expect(dialog).toBeVisible();
    await screenshot(page, AREA, '09c-leave-guard');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await answer()).toBe(false);
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toBeVisible();
    expect((await effective(page))?.reference_parts).toEqual(['Base']);

    await startLeave();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    expect(await answer()).toBe(true);
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toHaveCount(0);
    expect(await override(page)).toBeNull();
    // The caller now changes the hash: it goes through without a second question.
    await page.evaluate(() => {
      window.location.hash = '#/m/fixture-extras';
    });
    await page.evaluate(() => window.__pv!.whenReady());
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-extras');
    await expect(dialog).toHaveCount(0);
  });

  test('10. a schema error (empty direction vector) disables Download with a visible reason', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    const download = ap(page).getByRole('button', { name: 'Download' });
    await expect(download).toBeEnabled();
    // The number fields cannot produce an empty vector; an assembly applied from outside the editor can.
    await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      const a = JSON.parse(JSON.stringify(s.effectiveAssembly()));
      a.explode.Lid.direction = [];
      s.setAssemblyOverride(a);
    });
    await expect(download).toBeDisabled();
    const notice = ap(page).getByText('Save and Download are off: the assembly has errors');
    await expect(notice).toBeVisible();
    await expect(ap(page).getByText(/explode\.Lid\.direction/)).toBeVisible();
    await screenshot(page, AREA, '10-schema-error');
    // The bad assembly is one undo entry.
    await ap(page).getByRole('button', { name: 'Undo' }).click();
    await expect(download).toBeEnabled();
    await expect(notice).toHaveCount(0);
  });

  test('10b. warnings (zero-length direction) are listed but do not block', async ({ page }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Explode');
    const lid = page.locator('[data-explode-row="Lid"]');
    for (const axis of ['X', 'Y', 'Z']) await fillNumber(page, `Direction of Lid ${axis}`, 0);
    await expect(ap(page).getByText('Zero-length direction in explode.Lid; the part does not move.')).toBeVisible();
    await expect(ap(page).getByRole('button', { name: 'Download' })).toBeEnabled();
    await expect(lid).toBeVisible();
    await screenshot(page, AREA, '10b-warning');
  });

  test('11. outside edit mode: no gizmo, no override, no w or e shortcut, no frames while idle', async ({ page }) => {
    await openTwoBoxes(page);
    // The app's own shortcut registry, from the dev server's module graph (the same instance the app uses).
    const keys = () =>
      page.evaluate(async (url) => ((await import(/* @vite-ignore */ url)) as typeof import('../src/ui/useShortcut')).shortcuts.keys(), '/src/ui/useShortcut.ts');
    const check = async () => {
      expect(await gizmoShown(page)).toBe(false);
      expect(await page.evaluate(() => window.__pv!.viewport.overlay.getObjectByName('authoring-gizmo') ?? null)).toBeNull();
      expect(await override(page)).toBeNull();
      const k = await keys();
      expect(k).not.toContain('w');
      expect(k).not.toContain('e');
      expect(k.some((x) => x.toLowerCase().includes('z') && x.toLowerCase().includes('ctrl'))).toBe(false);
      await waitForIdle(page);
      expect(await countFrames(page, 1000)).toBe(0);
    };
    await check();

    // In edit mode with the gizmo: shortcuts registered, gizmo present, and still no frames while idle.
    await enterEdit(page);
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    expect(await gizmoShown(page)).toBe(true);
    expect(await keys()).toEqual(expect.arrayContaining(['w', 'e']));
    await page.locator('.pv-viewport').click({ position: { x: 5, y: 5 } });
    await page.evaluate(() => window.__pv!.store.getState().setSelected('Lid'));
    await page.keyboard.press('e');
    await expect(ap(page).getByRole('button', { name: 'Rotate with the handles' })).toHaveAttribute('aria-pressed', 'true');
    await waitForIdle(page);
    expect(await countFrames(page, 1000)).toBe(0);
    await screenshot(page, AREA, '11-rotate-gizmo');

    await page.getByRole('button', { name: 'Edit assembly' }).click();
    await expect(page.getByRole('region', { name: 'Edit assembly' })).toHaveCount(0);
    expect(await page.evaluate(() => window.__pv!.store.getState().tool)).toBeNull();
    await check();
    await page.keyboard.press('w');
    await page.keyboard.press('e');
    expect(await override(page)).toBeNull();
    await screenshot(page, AREA, '11-after-leaving');
  });
});

// --- API mock -----------------------------------------------------------------------------------

mockTest.describe('authoring on the API', () => {
  mockTest('12. save: one PUT with the draft, then a reload; the dirty indicator clears @mock', async ({ page, mockApi }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await page.locator('[data-part-flags="Lid"]').getByLabel('Reference').check();
    await chooseTarget(page, 'Steps');
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^1\. / }).click();
    await ap(page).getByRole('button', { name: 'Delete step' }).click();
    const draft = await effective(page);
    await expect(page.locator('[data-authoring-dirty]')).toHaveAttribute('data-authoring-dirty', 'true');
    const getsBefore = mockApi.requestsTo('GET', `/api/models/${MODEL}`).length;

    await ap(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('[data-authoring-dirty]')).toHaveAttribute('data-authoring-dirty', 'false');
    await expect(ap(page).getByText('No unsaved changes')).toBeVisible();
    const puts = mockApi.requestsTo('PUT', `/api/models/${MODEL}/assembly`);
    expect(puts.length).toBe(1);
    expect(puts[0].json).toEqual(draft);
    expect(mockApi.requestsTo('GET', `/api/models/${MODEL}`).length).toBeGreaterThan(getsBefore);
    const putIndex = mockApi.requests.indexOf(puts[0]);
    expect(mockApi.requests.slice(putIndex).some((r) => r.method === 'GET' && r.path === `/api/models/${MODEL}`)).toBe(true);
    // Still editing, on the reloaded model whose assembly is the saved one.
    const reloaded = await page.evaluate(() => window.__pv!.store.getState().model!.assembly);
    expect(reloaded).toEqual(draft);
    expect(mockApi.getOverride(MODEL)).toEqual(draft);
    await waitForIdle(page);
    await screenshot(page, AREA, '12-saved');
  });

  mockTest('12b. a schema error disables Save as well @mock', async ({ page, mockApi }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await page.locator('[data-part-flags="Lid"]').getByLabel('Reference').check();
    await expect(ap(page).getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      const a = JSON.parse(JSON.stringify(s.effectiveAssembly()));
      a.steps[0].approach.direction = [];
      s.setAssemblyOverride(a);
    });
    await expect(ap(page).getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect(ap(page).getByRole('button', { name: 'Download' })).toBeDisabled();
    await expect(ap(page).getByText(/steps\[0\]\.approach\.direction/)).toBeVisible();
    expect(mockApi.requestsTo('PUT', `/api/models/${MODEL}/assembly`).length).toBe(0);
    await screenshot(page, AREA, '12b-schema-error-save');
  });

  mockTest('13. reset saved override: a DELETE after confirmation @mock', async ({ page, mockApi }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await page.locator('[data-part-flags="Lid"]').getByLabel('Reference').check();
    await ap(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(ap(page).getByText('No unsaved changes')).toBeVisible();
    expect(mockApi.getOverride(MODEL)).toBeDefined();

    await ap(page).getByRole('button', { name: 'Reset saved override' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reset the saved assembly?' });
    await expect(dialog).toBeVisible();
    await screenshot(page, AREA, '13-reset-prompt');
    expect(mockApi.requestsTo('DELETE', `/api/models/${MODEL}/assembly`).length).toBe(0);
    await dialog.getByRole('button', { name: 'Reset' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(ap(page).getByText('Saved assembly reset')).toBeVisible();
    expect(mockApi.requestsTo('DELETE', `/api/models/${MODEL}/assembly`).length).toBe(1);
    expect(mockApi.getOverride(MODEL)).toBeUndefined();
    expect((await effective(page))?.reference_parts).toBeUndefined();
  });

  mockTest('14. another tool hides the gizmo and offers "Resume editing" @mock', async ({ page, mockApi }) => {
    await openTwoBoxes(page);
    await enterEdit(page);
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    expect(await gizmoShown(page)).toBe(true);
    expect(await page.evaluate(() => window.__pv!.store.getState().tool)).toBe('authoring');

    await page.evaluate(() => window.__pv!.store.getState().setTool('measure'));
    await expect(ap(page).getByRole('button', { name: 'Resume editing' })).toBeVisible();
    expect(await gizmoShown(page)).toBe(false);
    await waitForIdle(page);
    await screenshot(page, AREA, '14-paused');

    await ap(page).getByRole('button', { name: 'Resume editing' }).click();
    expect(await page.evaluate(() => window.__pv!.store.getState().tool)).toBe('authoring');
    expect(await gizmoShown(page)).toBe(true);
    await expect(ap(page).getByRole('button', { name: 'Resume editing' })).toHaveCount(0);
    expect(mockApi.requestsTo('PUT', `/api/models/${MODEL}/assembly`).length).toBe(0);
  });
});

// --- Real server, after the merge ---------------------------------------------------------------

test.describe('authoring on the server', () => {
  test('saved edits survive a page reload, and the other features follow the draft @server', async ({ page, request }) => {
    await openTwoBoxes(page);
    // Start from the input set's assembly.
    await request.delete(`/api/models/${MODEL}/assembly`);
    await page.reload();
    await page.evaluate(() => window.__pv!.whenReady());
    await enterEdit(page);

    // Scenario 1: move the lid up 5 mm.
    await chooseTarget(page, 'Placements');
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    await fillNumber(page, 'Move by Z', 5);
    await ap(page).getByRole('button', { name: 'Move', exact: true }).click();
    // Scenario 4: a tilted state.
    await chooseTarget(page, 'States');
    await ap(page).getByLabel('New state').fill('Tilted');
    await ap(page).getByRole('button', { name: 'Create' }).click();
    await ap(page).getByRole('list', { name: 'Parts', exact: true }).getByRole('button', { name: 'Lid', exact: true }).click();
    await fillNumber(page, 'Rotation X', 30);
    await expect(page.locator('[data-bottom-bar]')).toContainText('Tilted');
    // Scenario 5: step 2 distance 50; the steps panel follows a reorder; then delete a step.
    await chooseTarget(page, 'Steps');
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^2\. / }).click();
    await fillNumber(page, 'Approach distance', 50);
    await ap(page).getByRole('button', { name: 'Move step up' }).click();
    const stepsPanel = page.locator('[data-panel-slot="steps"]');
    await expect(stepsPanel).toContainText(/Put the lid on[\s\S]*Place the base/);
    await ap(page).getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: /^2\. / }).click();
    await ap(page).getByRole('button', { name: 'Delete step' }).click();
    const draft = (await effective(page))!;
    expect(draft.steps!.map((s) => s.title)).toEqual(['Put the lid on']);

    await ap(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(ap(page).getByText('No unsaved changes')).toBeVisible();
    await page.reload();
    await page.evaluate(() => window.__pv!.whenReady());

    const res = await request.get(`/api/models/${MODEL}`);
    const served = (await res.json()) as Model;
    expect(served.assembly).toEqual(draft);
    expect(served.assembly!.steps!.length).toBe(1);
    for (const view of [
      { stateId: 'assembled', explode: 0, step: null },
      { stateId: 'tilted', explode: 0, step: null },
      { stateId: 'assembled', explode: 1, step: null },
      { stateId: 'assembled', explode: 0, step: { index: 0, progress: 0 } },
    ]) {
      await setView(page, view);
      const expected = resolvePoses(served, draft, view);
      for (const id of ['Base', 'Lid']) expectClose((await partMatrix(page, id))!, expected.get(id)!.matrix, 1e-4);
    }
    await screenshot(page, AREA, 'server-after-reload');
    await request.delete(`/api/models/${MODEL}/assembly`);
  });

  test('STL files as a local mesh set: place two parts and download @server', async ({ page }) => {
    const files = builtFiles().stl;
    await openModel(page, MODEL);
    await page.locator('[data-open-picker]').setInputFiles(files);
    await page.waitForFunction(() => window.__pv!.store.getState().source === 'local' && window.__pv!.store.getState().status === 'ready');
    await enterEdit(page);
    await expect(ap(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await chooseTarget(page, 'Placements');
    const ids = await page.evaluate(() => window.__pv!.store.getState().model!.parts.map((p) => p.id));
    // Opening loose mesh files lays them out side by side as placements, so "Move by" adds to those.
    const before = (await effective(page))?.placements ?? {};
    const startOf = (id: string): number[] => {
      const spec = before[id] as { translate?: number[] } | undefined;
      expect(spec === undefined || 'translate' in spec, `placement of ${id} is a translation`).toBe(true);
      return spec?.translate ?? [0, 0, 0];
    };
    for (const [i, id] of ids.slice(0, 2).entries()) {
      await page.evaluate((p) => window.__pv!.store.getState().setSelected(p), id);
      await fillNumber(page, 'Move by X', 10 * (i + 1));
      await ap(page).getByRole('button', { name: 'Move', exact: true }).click();
    }
    const [download] = await Promise.all([page.waitForEvent('download'), ap(page).getByRole('button', { name: 'Download' }).click()]);
    const file = join(REPO_ROOT, 'test-results', AREA, 'download-mesh-set.assembly.json');
    await download.saveAs(file);
    const data = JSON.parse(readFileSync(file, 'utf8')) as Assembly;
    expect(checkAssemblySchema(data)).toEqual([]);
    for (const [i, id] of ids.slice(0, 2).entries()) {
      const start = startOf(id);
      const got = (data.placements![id] as { translate: number[] }).translate;
      expectClose(got, [start[0] + 10 * (i + 1), start[1], start[2]], 1e-4);
    }
    // The other parts keep the layout they opened with.
    for (const id of ids.slice(2)) expect(data.placements?.[id]).toEqual(before[id]);
    await screenshot(page, AREA, 'server-mesh-set');
  });

  test('a CAD model: long part labels stay inside the panel in every editor @server', async ({ page, request }) => {
    test.setTimeout(300_000);
    const built = builtFiles();
    const opened = await request.post('api/open', { data: { path: built.cad } });
    expect(opened.status()).toBe(200);
    const { id } = (await opened.json()) as { id: string };
    await openApp(page, `#/m/${encodeURIComponent(id)}`);
    await page.evaluate(() => window.__pv!.whenReady());
    await page.setViewportSize({ width: 1280, height: 720 });
    const longest = await page.evaluate(() => [...window.__pv!.store.getState().model!.parts].sort((a, b) => b.label.length - a.label.length)[0]);
    expect(longest.id).toBe(built.longLabelPart);
    expect(longest.label.length, 'the document has a long part label').toBeGreaterThan(40);

    await enterEdit(page);
    await page.evaluate((p) => window.__pv!.store.getState().setSelected(p), longest.id);
    for (const target of ['Parts', 'Placements', 'States', 'Explode'] as const) {
      await chooseTarget(page, target);
      if (target === 'States') {
        await ap(page).getByLabel('New state', { exact: true }).fill('Layout check');
        await ap(page).getByRole('button', { name: 'Create', exact: true }).click();
      }
      expect(await overflowing(page), `nothing overflows in ${target}`).toEqual([]);
      await screenshot(page, AREA, `server-long-labels-${target.toLowerCase()}`);
    }

    await chooseTarget(page, 'Steps');
    await ap(page).getByRole('button', { name: 'Add step', exact: true }).click();
    const add = ap(page).locator('[data-add-step-part]');
    await expect(add).toHaveAttribute('title', `Add ${longest.label}`);
    // The label is long enough to be cut with an ellipsis, so this checks the case that overflowed.
    expect(await add.evaluate((b) => (b.querySelector('.pv-button-text') as HTMLElement).scrollWidth > (b.querySelector('.pv-button-text') as HTMLElement).clientWidth)).toBe(true);
    expect(await overflowing(page), 'nothing overflows in Steps').toEqual([]);
    await add.scrollIntoViewIfNeeded();
    await screenshot(page, AREA, 'server-long-labels-steps');
    await add.click();
    expect(await overflowing(page), 'nothing overflows with the part in the step').toEqual([]);
    // Nothing is saved: leave without keeping the draft.
    await page.getByRole('button', { name: 'Edit assembly' }).click();
    await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard' }).click();
  });
});
