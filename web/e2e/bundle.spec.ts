// The static bundle (agent H): npm run bundle, served under a path prefix. Untagged tests run in the
// `static` project and bundle from the kit's server stub (started by the bundle command itself when
// nothing answers on PORT). @server tests run after the merge, on the real server.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { scanForLeaks } from '../../scripts/bundle';
import { startStaticServer } from '../../scripts/serve-static';
import type { StaticServer } from '../../scripts/serve-static';
import { sha256Hex } from '../../shared/hash';
import type { Model } from '../../shared/types';
import { REPO_ROOT, partTranslation, screenshot, waitForIdle, whenReady } from './support/helpers';
import { builtFiles } from './support/built';

const AREA = 'bundle';
const BUNDLE_DIR = join(REPO_ROOT, 'test-results', 'bundle');
const DIST = join(REPO_ROOT, 'web', 'dist');
const STUB_SERVER = `http://127.0.0.1:${Number(process.env.PORT || 5180)}`;

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PART_VIEWER_DATA_DIR: process.env.PART_VIEWER_DATA_DIR || 'test-results/bundle-data/data',
        PART_VIEWER_OVERRIDES_DIR: process.env.PART_VIEWER_OVERRIDES_DIR || 'test-results/bundle-data/overrides',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function runBundle(args: string[], server = STUB_SERVER): Promise<RunResult> {
  return run(['scripts/bundle.ts', '--server', server, ...args]);
}

function freshDir(name: string): string {
  const dir = join(BUNDLE_DIR, name);
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

/** Opens a served bundle and records every request the page makes. */
async function openBundle(page: Page, url: string): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(url);
  await page.waitForFunction(() => window.__pv !== undefined);
  return requests;
}

test.describe('static bundle', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

  let site: string;
  let served: StaticServer | null = null;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    // The bundle copies web/dist; build it from this checkout so it holds the current features.
    const r = await new Promise<number>((resolve) => {
      const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error'], { cwd: REPO_ROOT, stdio: 'ignore', windowsHide: true });
      child.once('exit', (code) => resolve(code ?? 1));
    });
    expect(r, 'vite build').toBe(0);
    site = freshDir('site');
  });

  test.afterAll(async () => {
    await served?.close();
  });

  test('two fixtures: served under /sub/, the Models menu lists both, the bundled assembly applies, no /api request', async ({ page }) => {
    const result = await runBundle(['--models', 'fixture-two-boxes,fixture-extras', '--out', site, '--title', 'Fixture boxes']);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain('Bundled 2 models into the folder "site"');
    expect(result.stdout).toMatch(/Total size [\d.]+ (kB|MB) in \d+ files/);
    for (const f of ['index.html', 'data/index.json', 'data/fixture-two-boxes/model.json', 'data/fixture-two-boxes/model.glb', 'data/fixture-extras/model.json', 'data/fixture-extras/model.glb']) {
      expect(existsSync(join(site, f)), f).toBe(true);
    }
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    expect(html.indexOf('window.__PV_DATA__={mode:"static",base:"./data/"}')).toBeLessThan(html.indexOf('type="module"'));
    expect(html).toContain('<title>Fixture boxes</title>');
    const model = JSON.parse(readFileSync(join(site, 'data/fixture-two-boxes/model.json'), 'utf8')) as Model;
    expect(model.warnings).toEqual([]);
    expect(model.fingerprint).toBe(sha256Hex(new Uint8Array(readFileSync(join(site, 'data/fixture-two-boxes/model.glb')))));
    expect(model.assembly?.explode?.Lid?.distance).toBe(25);

    served = await startStaticServer(site, { prefix: '/sub/' });
    const requests = await openBundle(page, served.url);
    await page.getByRole('button', { name: 'Models' }).click();
    const items = page.getByRole('menu', { name: 'Models' }).getByRole('menuitem');
    await expect(items).toHaveCount(2);
    await expect(items).toHaveText([/fixture two boxes/, /fixture extras/]);
    await items.filter({ hasText: 'fixture two boxes' }).click();
    await whenReady(page);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-two-boxes');

    const before = (await partTranslation(page, 'Lid'))!;
    await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 1 }));
    await waitForIdle(page);
    const after = (await partTranslation(page, 'Lid'))!;
    expect(after[2] - before[2]).toBeCloseTo(25);
    await screenshot(page, AREA, 'two-fixtures-exploded');

    expect(requests.filter((u) => new URL(u).pathname.includes('/api'))).toEqual([]);
    const origin = new URL(served.url).origin;
    expect(requests.filter((u) => u.startsWith(origin) && !new URL(u).pathname.startsWith('/sub/'))).toEqual([]);
    expect(requests.some((u) => u.includes('/sub/data/fixture-two-boxes/model.glb'))).toBe(true);
  });

  test('server-only controls are absent in the bundle', async ({ page }) => {
    expect(served, 'the first test serves the site').not.toBeNull();
    await openBundle(page, `${served!.url}#/m/fixture-extras`);
    await whenReady(page);
    await expect(page.getByRole('button', { name: 'Open recent' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Close model' })).toBeEnabled();
    await page.getByRole('button', { name: 'Models' }).click();
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Remove from the viewer' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Save model belongs to the opening-files feature, which is not in this branch; the full check is @server below.
    await expect(page.getByRole('button', { name: /save model/i })).toHaveCount(0);
    await screenshot(page, AREA, 'controls');
  });

  test('the leak scan passes on the bundle; a path planted in the app makes the command fail', async () => {
    expect(scanForLeaks(site)).toEqual([]);

    const planted = freshDir('planted-dist');
    cpSync(DIST, planted, { recursive: true });
    const js = readdirSync(join(planted, 'assets')).find((f) => f.endsWith('.js'))!;
    writeFileSync(join(planted, 'assets', js), `${readFileSync(join(planted, 'assets', js), 'utf8')}\n//# from D:/builds/viewer/main.ts\n`);
    const out = freshDir('planted-out');
    const r = await run(['scripts/bundle.ts', '--server', STUB_SERVER, '--models', 'fixture-two-boxes', '--out', out, '--dist', planted]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('would reveal local paths or the user name');
    expect(r.stderr).toContain(`assets/${js}`);
    expect(r.stderr).toContain('drive path');
    expect(r.stderr).not.toContain('D:/builds');
    expect(existsSync(out)).toBe(false);
  });

  test('a non-empty --out folder is refused with a clear message', async () => {
    const out = freshDir('not-empty');
    cpSync(join(REPO_ROOT, 'fixtures', 'index.json'), join(out, 'keep.json'));
    const r = await runBundle(['--models', 'fixture-two-boxes', '--out', out]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('The output folder "not-empty" is not empty. Choose an empty or new folder; nothing was written.');
    expect(readdirSync(out)).toEqual(['keep.json']);
  });

  test('one fixture: the site opens that model directly', async ({ page }) => {
    const out = freshDir('single');
    const r = await runBundle(['--models', 'fixture-extras', '--out', out]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain('Bundled 1 model into the folder "single"');
    const single = await startStaticServer(out, { prefix: '/sub/' });
    try {
      const requests = await openBundle(page, single.url);
      await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().model?.id ?? null)).toBe('fixture-extras');
      await whenReady(page);
      expect(new URL(page.url()).hash).toBe('#/m/fixture-extras');
      await screenshot(page, AREA, 'single-model');
      expect(requests.filter((u) => new URL(u).pathname.includes('/api'))).toEqual([]);
    } finally {
      await single.close();
    }
  });
});

// The real server, a CAD file opened by path, and every feature present.
test.describe('bundle on the real server', () => {
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('a CAD model bundles, opens, plays its assembly, has no server-only controls, and web/dist is untouched @server', async ({ page, baseURL }) => {
    const server = new URL(baseURL!).origin;

    const opened = await page.request.post(`${server}/api/open`, { data: { path: builtFiles().cad } });
    expect(opened.status()).toBe(200);
    const { id } = (await opened.json()) as { id: string };
    // Export it, then give it an assembly through the override so the explode and step controls have work.
    let res = await page.request.get(`${server}/api/models/${id}`);
    for (let i = 0; res.status() === 202 && i < 600; i++) {
      await page.waitForTimeout(500);
      res = await page.request.get(`${server}/api/models/${id}`);
    }
    expect(res.status()).toBe(200);
    const exported = (await res.json()) as Model;
    const [first, second] = exported.parts.map((p) => p.id);
    const put = await page.request.put(`${server}/api/models/${id}/assembly`, {
      data: {
        schema_version: 1,
        explode: { [first]: { direction: [0, 0, 1], distance: 30 } },
        steps: [
          { title: 'First part', parts: [first], approach: { direction: [0, 0, 1], distance: 20 } },
          { title: 'Second part', parts: [second], approach: { direction: [0, 0, 1], distance: 20 } },
        ],
      },
    });
    expect(put.status()).toBe(200);

    const distIndex = join(DIST, 'index.html');
    const before = sha256Hex(new Uint8Array(readFileSync(distIndex)));
    const out = freshDir('server-cad');
    try {
      const r = await runBundle(['--models', id, '--out', out], server);
      expect(r.code, r.stderr).toBe(0);
      expect(sha256Hex(new Uint8Array(readFileSync(distIndex)))).toBe(before);
      expect(scanForLeaks(out)).toEqual([]);

      const site = await startStaticServer(out, { prefix: '/sub/' });
      try {
        const requests = await openBundle(page, site.url);
        await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().model?.id ?? null), { timeout: 60_000 }).toBe(id);
        await whenReady(page);
        await screenshot(page, AREA, 'server-cad');

        // The assembly feature's Explode slider runs 0 to 300 (percent of the declared distances).
        const rest = (await partTranslation(page, first))!;
        const explode = page.getByRole('slider', { name: 'Explode' });
        await expect(explode).toHaveAttribute('max', '300');
        await explode.fill('100');
        await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().view.explode)).toBe(1);
        await waitForIdle(page);
        expect((await partTranslation(page, first))![2] - rest[2]).toBeCloseTo(30, 0);
        await screenshot(page, AREA, 'server-cad-exploded');

        await page.getByRole('button', { name: 'Next step' }).click();
        await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().view.step?.index ?? null)).toBe(0);
        await waitForIdle(page);
        await expect(page.locator('[data-step-info]')).toContainText('First part');
        await screenshot(page, AREA, 'server-cad-step');

        // Every server-only control of every feature is absent or read-only in a bundle.
        await expect(page.getByRole('button', { name: /save model/i })).toHaveCount(0);
        await expect(page.getByRole('button', { name: /import settings/i })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Open recent' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Models' }).click();
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveCount(1);
        await expect(page.getByRole('button', { name: 'Remove from the viewer' })).toHaveCount(0);
        await page.keyboard.press('Escape');

        // Edit assembly offers Download but no Save without a server.
        await page.getByRole('button', { name: 'Edit assembly' }).click();
        const panel = page.locator('[data-panel]');
        await expect(panel.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
        await expect(panel.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
        await screenshot(page, AREA, 'server-cad-edit');
        await page.getByRole('button', { name: 'Edit assembly' }).click();

        // A CAD file chosen with Open files is refused: there is no server to export it.
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'part.FCStd', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') });
        await expect(page.getByText('CAD files need the local viewer server.', { exact: false }).first()).toBeVisible();
        expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe(id);
        await screenshot(page, AREA, 'server-cad-cad-refused');
        expect(requests.filter((u) => new URL(u).pathname.includes('/api'))).toEqual([]);
      } finally {
        await site.close();
      }
    } finally {
      await page.request.delete(`${server}/api/models/${id}`);
    }
  });
});
