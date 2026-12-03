// Assembly playback (agent D): bottom bar, step player, states, explode, the steps panel, approach
// lines, following assembly changes. Fixture tests run in the `static` project; the warning notice
// on the API mock (@mock); the samples in examples/ on the real server (@server).

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test as mockTest } from './support/mockFixture';
import {
  REPO_ROOT,
  capture,
  colorDistance,
  countFrames,
  isPartDrawn,
  openApp,
  openModel,
  partTranslation,
  pixelsAt,
  projectToScreen,
  screenshot,
  waitForIdle,
  whenReady,
} from './support/helpers';
import type { Rgba, Vec3 } from './support/helpers';
import { bar, playEveryStep, scrubTo, trackErrors, view, visibleCue, waitForStep } from './support/assemblyPlayback';

const AREA = 'assembly';

function expectVec(actual: Vec3 | null, expected: Vec3, digits = 3): void {
  expect(actual).not.toBeNull();
  for (let i = 0; i < 3; i++) expect(actual![i]).toBeCloseTo(expected[i], digits);
}

const stepsPanel = (page: Page) => page.locator('[data-panel-slot="steps"]');

/** Takes focus away from controls, so Space and the arrows reach the app shortcuts. */
async function focusBody(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test.describe('assembly playback', () => {
  test('explode at 50 %: Lid uses its explode entry, Base falls back to its step approach', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    const slider = bar(page).getByRole('slider', { name: 'Explode' });
    await expect(slider).toBeVisible();
    await slider.fill('50');
    await waitForIdle(page);
    expect((await view(page)).explode).toBeCloseTo(0.5);
    expectVec(await partTranslation(page, 'Lid'), [0, 0, 12.5]);
    expectVec(await partTranslation(page, 'Base'), [0, 0, -10]);
    await expect(bar(page)).toContainText('50 %');
    await screenshot(page, AREA, 'explode-50');
    expect(errors).toEqual([]);
  });

  test('state "Lid open" animates from assembled to open', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    // Record Lid's y offset on every frame of the animation.
    await page.evaluate(() => {
      const w = window as unknown as { __lidY: number[] };
      w.__lidY = [];
      window.__pv!.viewport.onBeforeRender(() => {
        const part = window.__pv!.viewport.getPart('Lid')!;
        part.group.updateWorldMatrix(true, false);
        w.__lidY.push(part.group.matrixWorld.elements[13]);
      });
    });
    await bar(page).getByLabel('State').selectOption({ label: 'Lid open' });
    await waitForIdle(page);
    expectVec(await partTranslation(page, 'Lid'), [0, 40, 0]);
    const ys = await page.evaluate(() => (window as unknown as { __lidY: number[] }).__lidY);
    expect(ys.some((y) => y > 1 && y < 39)).toBe(true);
    const v = await view(page);
    expect(v.stateId).toBe('open');
    expect(v.stateBlend).toBeUndefined();
    await screenshot(page, AREA, 'state-lid-open');

    await bar(page).getByLabel('State').selectOption({ label: 'Assembled' });
    await waitForIdle(page);
    expectVec(await partTranslation(page, 'Lid'), [0, 0, 0]);
    expect(errors).toEqual([]);
  });

  test('steps: start of step 1, next to step 2, title, note and the approach line', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 0.4 }));
    await bar(page).getByRole('button', { name: 'Next step' }).click();
    // Entering step mode sets explode to 0 and the state to assembled.
    let v = await view(page);
    expect(v.step?.index).toBe(0);
    expect(v.explode).toBe(0);
    await waitForIdle(page);

    await scrubTo(page, 0);
    await waitForIdle(page);
    v = await view(page);
    expect(v.step).toEqual({ index: 0, progress: 0 });
    expect(await isPartDrawn(page, 'Lid')).toBe(false);
    expect(await isPartDrawn(page, 'Base')).toBe(true);
    expectVec(await partTranslation(page, 'Base'), [0, 0, -20]);
    await expect(bar(page)).toContainText('Step 1 of 2');
    await expect(bar(page)).toContainText('Place the base');
    await expect(bar(page)).toContainText('The base rises into place from below.');
    await screenshot(page, AREA, 'step-1-start');

    await bar(page).getByRole('button', { name: 'Next step' }).click();
    await waitForIdle(page);
    v = await view(page);
    expect(v.step).toEqual({ index: 1, progress: 1 });
    expect(await isPartDrawn(page, 'Lid')).toBe(true);
    expectVec(await partTranslation(page, 'Lid'), [0, 0, 0]);
    expectVec(await partTranslation(page, 'Base'), [0, 0, 0]);
    await expect(bar(page)).toContainText('Step 2 of 2');
    await expect(bar(page)).toContainText('Put the lid on');

    // Mid-step: the dashed line runs from the start (Lid centre 30 mm up) to the seat.
    await scrubTo(page, 1.5);
    await waitForIdle(page);
    expectVec(await partTranslation(page, 'Lid'), [0, 0, 15]);
    const lines = await page.evaluate(() => {
      const out: { name: string; visible: boolean }[] = [];
      window.__pv!.viewport.overlay.traverse((o) => {
        if (o.name.startsWith('approach')) out.push({ name: o.name, visible: o.visible });
      });
      return out;
    });
    expect(lines.map((l) => l.name).sort()).toEqual(['approach-head:Lid', 'approach:Lid']);
    const png = await screenshot(page, AREA, 'step-2-mid-approach-line');
    // Sample the screen along the line between start (z = 42.5) and the arrowhead (z = 12.5).
    const samples: { x: number; y: number }[] = [];
    for (let z = 16; z <= 40; z += 0.5) samples.push(await projectToScreen(page, [20, 15, z]));
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pv-color-accent').trim());
    const rgb = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16)) as [number, number, number];
    const pixels: Rgba[] = await pixelsAt(page, png, samples);
    const onLine = pixels.filter((p) => colorDistance(p, rgb) < 60).length;
    expect(onLine).toBeGreaterThan(samples.length / 4);
    // The step's parts are highlighted while it is active.
    await expect(stepsPanel(page).getByRole('button', { name: 'Step 2 of 2: Put the lid on' })).toHaveAttribute('aria-pressed', 'true');

    await bar(page).getByRole('button', { name: 'Show all' }).click();
    await waitForIdle(page);
    expect((await view(page)).step).toBeNull();
    const overlayCount = await page.evaluate(() => {
      let n = 0;
      window.__pv!.viewport.overlay.traverse((o) => {
        if (o.name.startsWith('approach')) n++;
      });
      return n;
    });
    expect(overlayCount).toBe(0);
    expect(errors).toEqual([]);
  });

  test('play runs both steps and stops; Space pauses and resumes; arrows move; next twice quickly', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await page.evaluate(() => {
      const w = window as unknown as { __steps: number[] };
      w.__steps = [];
      window.__pv!.store.subscribe((s) => {
        if (s.view.step && w.__steps[w.__steps.length - 1] !== s.view.step.index) w.__steps.push(s.view.step.index);
      });
    });
    await bar(page).getByRole('button', { name: 'Play steps' }).click();
    await expect(bar(page).getByRole('button', { name: 'Pause steps' })).toBeVisible();
    await expect(bar(page).getByRole('button', { name: 'Play steps' })).toBeVisible({ timeout: 10_000 });
    await waitForIdle(page);
    expect(await page.evaluate(() => (window as unknown as { __steps: number[] }).__steps)).toEqual([0, 1]);
    expect((await view(page)).step).toEqual({ index: 1, progress: 1 });
    await screenshot(page, AREA, 'play-finished');

    // Space restarts from step 1 (the end was reached), pauses, resumes.
    await focusBody(page);
    await page.keyboard.press('Space');
    await expect(bar(page).getByRole('button', { name: 'Pause steps' })).toBeVisible();
    await page.waitForFunction(() => (window.__pv!.store.getState().view.step?.progress ?? 0) > 0.05);
    await page.keyboard.press('Space');
    await expect(bar(page).getByRole('button', { name: 'Play steps' })).toBeVisible();
    const paused = (await view(page)).step!;
    expect(paused.index).toBe(0);
    expect(paused.progress).toBeGreaterThan(0);
    expect(paused.progress).toBeLessThan(1);
    expect(await countFrames(page, 500)).toBe(0);
    expect((await view(page)).step).toEqual(paused);
    await screenshot(page, AREA, 'paused-mid-step');
    await page.keyboard.press('Space');
    await page.waitForFunction((p) => (window.__pv!.store.getState().view.step?.progress ?? 0) > p + 0.02 || (window.__pv!.store.getState().view.step?.index ?? 0) > 0, paused.progress);
    await page.keyboard.press('Space');
    await waitForIdle(page);

    // Arrow keys move between steps.
    await scrubTo(page, 0);
    await focusBody(page);
    await page.keyboard.press('ArrowRight');
    expect((await view(page)).step?.index).toBe(1);
    await waitForIdle(page);
    await page.keyboard.press('ArrowLeft');
    expect((await view(page)).step?.index).toBe(0);
    await waitForIdle(page);
    expect((await view(page)).step).toEqual({ index: 0, progress: 1 });

    // Next twice quickly during a step: ends seated on step 2, nothing left running.
    await stepsPanel(page).getByRole('button', { name: 'Step 1 of 2: Place the base' }).click();
    await page.waitForFunction(() => {
      const step = window.__pv!.store.getState().view.step;
      return step !== null && step.index === 0 && step.progress > 0 && step.progress < 0.9;
    });
    await page.evaluate(() => {
      const next = document.querySelector<HTMLButtonElement>('[data-assembly-bar] button[aria-label="Next step"]')!;
      next.click();
      next.click();
    });
    await waitForIdle(page);
    expect((await view(page)).step).toEqual({ index: 1, progress: 1 });
    expect(await countFrames(page, 1000)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('the approach cue shows only while a step is under way and never when exploded', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await bar(page).getByRole('button', { name: 'Play steps' }).click();
    await page.waitForFunction(() => {
      const step = window.__pv!.store.getState().view.step;
      return step !== null && step.index === 1 && step.progress > 0.05 && step.progress < 0.9;
    });
    expect(await visibleCue(page)).toEqual(['approach-head:Lid', 'approach:Lid']);
    await expect(bar(page).getByRole('button', { name: 'Play steps' })).toBeVisible({ timeout: 10_000 });
    await waitForIdle(page);
    expect((await view(page)).step).toEqual({ index: 1, progress: 1 });
    expect(await visibleCue(page)).toEqual([]);
    await screenshot(page, AREA, 'cue-gone-after-play');

    // Scrubbing back into the step shows where the part comes from again; exploding hides it.
    await scrubTo(page, 1.5);
    expect(await visibleCue(page)).toEqual(['approach-head:Lid', 'approach:Lid']);
    await bar(page).getByRole('slider', { name: 'Explode' }).fill('100');
    await waitForIdle(page);
    expect((await view(page)).explode).toBe(1);
    expect(await visibleCue(page)).toEqual([]);
    await screenshot(page, AREA, 'cue-hidden-when-exploded');
    await bar(page).getByRole('slider', { name: 'Explode' }).fill('0');
    expect(await visibleCue(page)).toEqual(['approach-head:Lid', 'approach:Lid']);
    expect(errors).toEqual([]);
  });

  test('clicking step 2 in the panel jumps there', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    const panel = stepsPanel(page);
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    await expect(panel).toContainText('Place the base');
    await expect(panel).toContainText('1 part');
    await panel.getByRole('button', { name: 'Step 2 of 2: Put the lid on' }).click();
    expect((await view(page)).step?.index).toBe(1);
    await waitForIdle(page);
    expect((await view(page)).step).toEqual({ index: 1, progress: 1 });
    await expect(panel.getByRole('button', { name: 'Step 2 of 2: Put the lid on' })).toHaveAttribute('aria-pressed', 'true');
    await screenshot(page, AREA, 'panel-step-2');
    expect(errors).toEqual([]);
  });

  test('an empty assembly removes the bottom bar and shows the empty state', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await expect(bar(page)).toBeVisible();
    await page.evaluate(() => window.__pv!.store.getState().setAssemblyOverride({ schema_version: 1 }));
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('[data-bottom-bar]')).toBeHidden();
    await expect(stepsPanel(page)).toContainText('No assembly data');
    await expect(stepsPanel(page)).toContainText('Add an assembly file or use Edit assembly.');
    await screenshot(page, AREA, 'empty-assembly');
    expect(errors).toEqual([]);
  });

  test('an assembly that loses its second step clamps the view to step 1', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await stepsPanel(page).getByRole('button', { name: 'Step 2 of 2: Put the lid on' }).click();
    await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      const a = structuredClone(s.model!.assembly!);
      a.steps = a.steps!.slice(0, 1);
      a.states = [];
      s.setAssemblyOverride(a);
    });
    await waitForIdle(page);
    expect((await view(page)).step).toEqual({ index: 0, progress: 1 });
    await expect(bar(page)).toContainText('Step 1 of 1');
    await expect(stepsPanel(page).getByRole('listitem')).toHaveCount(1);
    await expect(bar(page).getByLabel('State')).toHaveCount(0);
    expect(await isPartDrawn(page, 'Lid')).toBe(true);
    await screenshot(page, AREA, 'clamped-to-step-1');
    expect(errors).toEqual([]);
  });

  test('a deleted current state falls back to assembled', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    await bar(page).getByLabel('State').selectOption({ label: 'Lid open' });
    await waitForIdle(page);
    await page.evaluate(() => {
      const s = window.__pv!.store.getState();
      s.setAssemblyOverride({ ...structuredClone(s.model!.assembly!), states: [] });
    });
    await waitForIdle(page);
    expect((await view(page)).stateId).toBe('assembled');
    expectVec(await partTranslation(page, 'Lid'), [0, 0, 0]);
    expect(errors).toEqual([]);
  });

  test('fixture-extras has no playback data: no bottom bar', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-extras');
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('[data-bottom-bar]')).toBeHidden();
    await expect(stepsPanel(page)).toContainText('No assembly data');
    await screenshot(page, AREA, 'extras-no-bar');
    expect(errors).toEqual([]);
  });

  test('after every animation nothing renders for two seconds', async ({ page }) => {
    const errors = trackErrors(page);
    await openModel(page, 'fixture-two-boxes');
    const quiet = async () => {
      await waitForIdle(page);
      expect(await countFrames(page, 2000)).toBe(0);
    };
    await bar(page).getByLabel('State').selectOption({ label: 'Lid open' });
    await quiet();
    await bar(page).getByRole('slider', { name: 'Explode' }).fill('70');
    await quiet();
    await bar(page).getByRole('button', { name: 'Play steps' }).click();
    await expect(bar(page).getByRole('button', { name: 'Play steps' })).toBeVisible({ timeout: 10_000 });
    await quiet();
    await bar(page).getByRole('button', { name: 'Previous step' }).click();
    await quiet();
    await stepsPanel(page).getByRole('button', { name: 'Step 2 of 2: Put the lid on' }).click();
    await quiet();
    // The camera did not move by itself during any of it.
    await screenshot(page, AREA, 'idle-after-animations');
    expect(errors).toEqual([]);
  });
});

mockTest('an assembly warning from the server shows in the panel @mock', async ({ page, mockApi }) => {
  const id = mockApi.addModel({
    title: 'stale assembly',
    inputAssembly: {
      schema_version: 1,
      steps: [
        { title: 'Place the base', parts: ['Base'] },
        { title: 'Fit the missing part', parts: ['RemovedPart'], approach: { direction: [0, 0, 1], distance: 10 } },
      ],
    },
  });
  await openApp(page, `#/m/${encodeURIComponent(id)}`);
  await whenReady(page);
  const warnings = await page.evaluate(() => window.__pv!.store.getState().model!.warnings);
  expect(warnings.some((w) => w.startsWith('assembly: '))).toBe(true);
  const notice = stepsPanel(page).locator('.pv-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('RemovedPart');
  await screenshot(page, AREA, 'mock-assembly-warning');
});

// --- The samples in examples/ on the real server -----------------------------------------------

// Every sample folder holds a CAD file with its assembly file beside it. Only what must hold for any
// sample is checked: the assembly applies without warnings and every step plays.
const SAMPLES = readdirSync(join(REPO_ROOT, 'examples'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(REPO_ROOT, 'examples', d.name)).filter((f) => /\.fcstd$/i.test(f)).map((f) => ({ name: d.name, cad: join(REPO_ROOT, 'examples', d.name, f).replace(/\\/g, '/') })));

test.describe('samples @server', () => {
  test('there is at least one sample @server', () => {
    expect(SAMPLES.length).toBeGreaterThan(0);
  });

  for (const sample of SAMPLES) {
    test(`${sample.name}: its assembly file applies without warnings and every step plays @server`, async ({ page, request }) => {
      test.setTimeout(300_000);
      await playEveryStep(page, request, AREA, sample);
    });
  }
});
