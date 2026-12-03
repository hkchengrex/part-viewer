// End-to-end tests of the real server with the built app (project `server`, tests tagged @server).
// The CAD test needs the real exporter (FreeCAD); it opens a document built for the run.

import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { builtFiles } from './support/built';

interface PvHook {
  store: { getState(): { status: string; error: string | null; model: { id: string; parts: { id: string }[]; warnings: string[] } | null } };
  viewport: { getPart(id: string): unknown; getVisibleBox(): { isEmpty(): boolean } };
  whenReady(): Promise<void>;
}

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync('test-results/server', { recursive: true });
  await page.screenshot({ path: `test-results/server/${name}.png` });
}

async function waitForModel(page: Page, timeoutMs: number): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __pv?: PvHook }).__pv !== undefined, undefined, { timeout: 30_000 });
  await page.evaluate((ms) => {
    const pv = (window as unknown as { __pv: PvHook }).__pv;
    return Promise.race([pv.whenReady(), new Promise((_, reject) => setTimeout(() => reject(new Error('model did not load in time')), ms))]);
  }, timeoutMs);
}

function modelSummary(page: Page) {
  return page.evaluate(() => {
    const pv = (window as unknown as { __pv: PvHook }).__pv;
    const s = pv.store.getState();
    return {
      status: s.status,
      parts: s.model?.parts.map((p) => p.id) ?? [],
      drawn: s.model?.parts.filter((p) => pv.viewport.getPart(p.id) !== undefined).length ?? 0,
      visibleBoxEmpty: pv.viewport.getVisibleBox().isEmpty(),
    };
  });
}

test.describe('real server @server', () => {
  test('serves a fixture to the viewer @server', async ({ page, request }) => {
    expect((await request.get('/api/health')).ok()).toBe(true);
    await page.goto('#/m/fixture-two-boxes');
    await waitForModel(page, 30_000);
    const s = await modelSummary(page);
    expect(s.status).toBe('ready');
    expect(s.parts).toEqual(['Base', 'Lid']);
    expect(s.drawn).toBe(2);
    expect(s.visibleBoxEmpty).toBe(false);
    await screenshot(page, 'fixture-two-boxes');
  });

  test('opens a CAD file by path, exports it and renders its parts @server', async ({ page, request }) => {
    test.setTimeout(5 * 60_000);
    const built = builtFiles();
    const res = await request.post('/api/open', { data: { path: built.cad } });
    expect(res.status()).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect(id).toMatch(/^test-bracket-[0-9a-f]{8}$/);
    await page.goto(`#/m/${id}`);
    await waitForModel(page, 4 * 60_000);
    const s = await modelSummary(page);
    expect(s.status).toBe('ready');
    expect([...s.parts].sort()).toEqual([...built.parts].sort());
    expect(s.drawn).toBe(s.parts.length);
    expect(s.visibleBoxEmpty).toBe(false);
    await screenshot(page, 'cad-by-path');

    const body = await (await request.get(`/api/models/${id}`)).text();
    expect(body).not.toMatch(/[A-Za-z]:[\\/]/);
  });
});
