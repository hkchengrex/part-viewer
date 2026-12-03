// Assembly playback helpers shared by assembly.spec.ts and by tests that open a real CAD file:
// the bottom bar, the approach cue, step waits, and a routine that plays every step of a model.

import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { openApp, screenshot, waitForIdle } from './helpers';

/** Collects uncaught page errors; assert it is empty at the end of a test. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // Failed requests are checked through their responses below, where the URL is known.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  page.on('response', (r) => {
    // The dev server has no favicon; that request is the browser's, not the app's.
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(`${r.status()} ${r.url()}`);
  });
  return errors;
}

export async function view(page: Page) {
  return page.evaluate(() => window.__pv!.store.getState().view);
}

export const bar = (page: Page) => page.locator('[data-assembly-bar]');

/** Names of the approach cue objects in the overlay that are drawn. */
export async function visibleCue(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    window.__pv!.viewport.overlay.traverse((o) => {
      if (!o.name.startsWith('approach')) return;
      let shown = true;
      for (let p: typeof o | null = o; p; p = p.parent) if (!p.visible) shown = false;
      if (shown) out.push(o.name);
    });
    return out.sort();
  });
}

/** Waits until step `index` is seated (the playback animation has finished it). */
export async function waitForStep(page: Page, index: number, timeout = 60_000): Promise<void> {
  await page.waitForFunction(
    (i) => {
      const step = window.__pv!.store.getState().view.step;
      return step !== null && step.index === i && step.progress >= 1;
    },
    index,
    { timeout },
  );
}

/** Moves the step scrubber to a position (0 to the step count). */
export async function scrubTo(page: Page, position: number): Promise<void> {
  await bar(page).getByRole('slider', { name: 'Steps' }).fill(String(position));
}

export interface PlaybackTarget {
  /** Used in screenshot names. */
  name: string;
  /** Absolute path of the CAD file, with forward slashes. */
  cad: string;
  /** Applied through the server and removed again; leave out to use the assembly file beside the CAD file. */
  assembly?: unknown;
}

/**
 * Opens a CAD file by path on the real server and plays every step of its assembly: no assembly
 * warning, each step seats, the approach cue shows halfway through a step that has an approach,
 * and the page reports no error. Takes screenshots under test-results/<area>/<name>/.
 */
export async function playEveryStep(page: Page, request: APIRequestContext, area: string, target: PlaybackTarget): Promise<void> {
  const errors = trackErrors(page);
  const opened = await request.post('api/open', { data: { path: target.cad } });
  expect(opened.status()).toBe(200);
  const { id } = (await opened.json()) as { id: string };
  // Load once so the model is exported before an assembly is applied.
  await openApp(page, `#/m/${encodeURIComponent(id)}`);
  await page.evaluate(() => window.__pv!.whenReady());
  if (target.assembly !== undefined) {
    const put = await request.put(`api/models/${encodeURIComponent(id)}/assembly`, { data: target.assembly });
    expect(put.status()).toBe(200);
    expect(((await put.json()) as { warnings: string[] }).warnings).toEqual([]);
    await page.evaluate(() => window.__pv!.store.getState().reloadModel());
    await page.evaluate(() => window.__pv!.whenReady());
  }
  const model = await page.evaluate(() => window.__pv!.store.getState().model!);
  expect(model.warnings.filter((w) => w.startsWith('assembly: '))).toEqual([]);
  const count = model.assembly?.steps?.length ?? 0;
  expect(count).toBeGreaterThan(0);
  await page.evaluate(() => window.__pv!.viewport.fit());
  await bar(page).getByRole('button', { name: 'Next step' }).click();
  for (let i = 0; i < count; i++) {
    // Wait on the store, not on idleness: with a heavy model one software-rendered frame can take
    // longer than waitForIdle's quiet window, so "no frame for 300 ms" can be seen mid-animation.
    await waitForStep(page, i);
    await waitForIdle(page, 300, 60_000);
    expect((await view(page)).step).toEqual({ index: i, progress: 1 });
    expect(await visibleCue(page)).toEqual([]);
    await screenshot(page, `${area}/${target.name}`, `step-${String(i + 1).padStart(2, '0')}`);
    // Halfway through the step, the cue shows where its parts come from.
    await scrubTo(page, i + 0.5);
    await waitForIdle(page, 300, 60_000);
    if (model.assembly!.steps![i].approach) expect((await visibleCue(page)).length).toBeGreaterThan(0);
    await screenshot(page, `${area}/${target.name}`, `step-${String(i + 1).padStart(2, '0')}-approach`);
    if (i < count - 1) await bar(page).getByRole('button', { name: 'Next step' }).click();
  }
  await bar(page).getByRole('button', { name: 'Show all' }).click();
  await bar(page).getByRole('slider', { name: 'Explode' }).fill('100');
  await waitForIdle(page);
  await screenshot(page, `${area}/${target.name}`, 'exploded');
  // Leave the model as it was: remove the override again.
  if (target.assembly !== undefined) await request.delete(`api/models/${encodeURIComponent(id)}/assembly`);
  expect(errors).toEqual([]);
}
