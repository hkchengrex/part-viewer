// Helpers for end-to-end tests (kit). They work in every Playwright project and on any core that keeps
// contracts section 10; they reach the app only through the URL, the DOM and the test hook window.__pv.
//
//   import { openModel, partMatrix, screenshot } from './support/helpers';
//   await openModel(page, 'fixture-two-boxes');              // navigates, waits for whenReady()
//   const m = await partMatrix(page, 'Lid');                 // 16 numbers, column-major
//   await screenshot(page, 'my-area', 'lid-open');           // test-results/my-area/lid-open.png
//
// Navigation keeps the project's base query: in the `static` project the base URL carries
// `?data=static`, and `page.goto('/')` would drop it. Always navigate with these helpers or with a
// relative hash URL such as `page.goto('#/m/fixture-two-boxes')`.

import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { PvTestHook } from '../../src/app/testHook';

/** The repository root (screenshots go to <root>/test-results/<area>/). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export type Vec3 = [number, number, number];

declare global {
  interface Window {
    __pv?: PvTestHook;
  }
}

/** The app URL for a hash route, keeping the project's base query and adding `params`. */
export function appUrl(hash = '#/', params: Record<string, string> = {}): string {
  const base = test.info().project.use.baseURL ?? 'http://127.0.0.1:5173/';
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.hash = hash.startsWith('#') ? hash.slice(1) : hash;
  return url.toString();
}

/**
 * Loads the app at a hash route (a full page load) and waits for the test hook. `testFeature: true`
 * adds `?testFeature=1` (the kit's test feature next to the real features); `testFeature: 'only'` adds
 * `?testFeature=only` (the test feature alone, for slot layout tests).
 */
export async function openApp(page: Page, hash = '#/', opts: { testFeature?: boolean | 'only'; params?: Record<string, string> } = {}): Promise<void> {
  const params = { ...(opts.params ?? {}) };
  if (opts.testFeature) params.testFeature = opts.testFeature === 'only' ? 'only' : '1';
  await page.goto(appUrl(hash, params));
  await page.waitForFunction(() => window.__pv !== undefined);
}

/** Waits for window.__pv.whenReady(): the loading model has drawn its first frame. Rejects when the load fails. */
export async function whenReady(page: Page): Promise<void> {
  await page.evaluate(() => window.__pv!.whenReady());
}

/**
 * Opens a model by id and waits until it is drawn. On a page that is already loaded (and has the same
 * query) this changes only the hash, as a user navigating inside the app would.
 */
export async function openModel(page: Page, id: string, opts: { testFeature?: boolean | 'only'; params?: Record<string, string> } = {}): Promise<void> {
  const hash = `#/m/${encodeURIComponent(id)}`;
  const loaded = await page.evaluate(() => window.__pv !== undefined).catch(() => false);
  if (loaded && !opts.testFeature && !opts.params) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
  } else {
    await openApp(page, hash, opts);
  }
  await whenReady(page);
}

/** A part group's world matrix (16 numbers, column-major), or null when the part does not exist. */
export async function partMatrix(page: Page, partId: string): Promise<number[] | null> {
  return page.evaluate((id) => {
    const part = window.__pv!.viewport.getPart(id);
    if (!part) return null;
    part.group.updateWorldMatrix(true, false);
    return part.group.matrixWorld.toArray();
  }, partId);
}

/** The translation of a part's world matrix. */
export async function partTranslation(page: Page, partId: string): Promise<Vec3 | null> {
  const m = await partMatrix(page, partId);
  return m ? [m[12], m[13], m[14]] : null;
}

/** True when a part is drawn: its mesh and every ancestor are visible. */
export async function isPartDrawn(page: Page, partId: string): Promise<boolean> {
  return page.evaluate((id) => {
    const part = window.__pv!.viewport.getPart(id);
    if (!part) return false;
    let o: { visible: boolean; parent: unknown } | null = part.mesh as unknown as { visible: boolean; parent: unknown };
    while (o) {
      if (!o.visible) return false;
      o = o.parent as typeof o;
    }
    return true;
  }, partId);
}

/** A part's box in the current pose, as [min, max]. */
export async function partBox(page: Page, partId: string): Promise<[Vec3, Vec3]> {
  return page.evaluate((id) => {
    const b = window.__pv!.viewport.getPartBox(id);
    return [b.min.toArray() as [number, number, number], b.max.toArray() as [number, number, number]];
  }, partId);
}

/** The box of the visible parts, as [min, max]; null when it is empty. */
export async function visibleBox(page: Page): Promise<[Vec3, Vec3] | null> {
  return page.evaluate(() => {
    const b = window.__pv!.viewport.getVisibleBox();
    if (b.isEmpty()) return null;
    return [b.min.toArray() as [number, number, number], b.max.toArray() as [number, number, number]];
  });
}

/** Projects a world point to client coordinates with Viewport.project. */
export async function projectToScreen(page: Page, world: Vec3): Promise<{ x: number; y: number }> {
  return page.evaluate(([x, y, z]) => {
    const v = window.__pv!.viewport.camera.position.clone().set(x, y, z);
    return window.__pv!.viewport.project(v);
  }, world);
}

/** Projects a world point and clicks it with the mouse. */
export async function clickWorldPoint(page: Page, world: Vec3): Promise<{ x: number; y: number }> {
  const p = await projectToScreen(page, world);
  await page.mouse.click(p.x, p.y);
  return p;
}

/** Saves a full-page screenshot to test-results/<area>/<name>.png and returns the PNG bytes. */
export async function screenshot(page: Page, area: string, name: string, opts: { clip?: { x: number; y: number; width: number; height: number } } = {}): Promise<Buffer> {
  const path = join(REPO_ROOT, 'test-results', area, `${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  return page.screenshot({ path, clip: opts.clip, animations: 'disabled', caret: 'hide' });
}

/** A screenshot that is not saved (for pixel comparisons). */
export async function capture(page: Page): Promise<Buffer> {
  return page.screenshot({ animations: 'disabled', caret: 'hide' });
}

/** Counts frames the viewport renders during `ms` (through Viewport.onBeforeRender). */
export async function countFrames(page: Page, ms: number): Promise<number> {
  return page.evaluate(
    (duration) =>
      new Promise<number>((resolve) => {
        let n = 0;
        const remove = window.__pv!.viewport.onBeforeRender(() => {
          n++;
        });
        setTimeout(() => {
          remove();
          resolve(n);
        }, duration);
      }),
    ms,
  );
}

/** Waits until the viewport has rendered no frame for `quietMs` (animations, camera moves finished). */
export async function waitForIdle(page: Page, quietMs = 300, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    if ((await countFrames(page, quietMs)) === 0) return;
    if (Date.now() - start > timeoutMs) throw new Error(`The viewport kept rendering for ${timeoutMs} ms.`);
  }
}

export type Rgba = [number, number, number, number];

/** Reads pixels (CSS pixel coordinates) out of a PNG screenshot, decoding it in the page. */
export async function pixelsAt(page: Page, png: Buffer, points: { x: number; y: number }[]): Promise<Rgba[]> {
  return page.evaluate(
    async ({ data, pts }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const ratio = bitmap.width / window.innerWidth;
      return pts.map(({ x, y }) => {
        const d = ctx.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data;
        return [d[0], d[1], d[2], d[3]] as [number, number, number, number];
      });
    },
    { data: png.toString('base64'), pts: points },
  );
}

/** Number of pixels that differ between two PNG screenshots of the same size (optionally inside a clip). */
export async function diffPixels(page: Page, a: Buffer, b: Buffer, tolerance = 0): Promise<number> {
  return page.evaluate(
    async ({ x, y, tol }) => {
      const decode = async (data: string) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [ia, ib] = await Promise.all([decode(x), decode(y)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return Number.POSITIVE_INFINITY;
      let n = 0;
      for (let i = 0; i < ia.data.length; i += 4) {
        if (
          Math.abs(ia.data[i] - ib.data[i]) > tol ||
          Math.abs(ia.data[i + 1] - ib.data[i + 1]) > tol ||
          Math.abs(ia.data[i + 2] - ib.data[i + 2]) > tol
        ) n++;
      }
      return n;
    },
    { x: a.toString('base64'), y: b.toString('base64'), tol: tolerance },
  );
}

/** Euclidean distance between two colours (RGB). */
export function colorDistance(a: Rgba | [number, number, number], b: Rgba | [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Relative luminance-like brightness (0 to 255). */
export function brightness(c: Rgba | [number, number, number]): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** The client rectangle of the viewport's domElement. */
export async function viewportRect(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.evaluate(() => {
    const r = window.__pv!.viewport.domElement.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
}

/** The bounding box of a locator, failing clearly when it is not rendered. */
export async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`${locator} has no bounding box (not rendered).`);
  return b;
}

/**
 * URL of a module that re-exports the app's Three.js instance. It exists only on the Vite dev server
 * (static and mock projects); prefer `ensureThree`, which also works on the built app.
 */
export const THREE_MODULE_URL = '/src/testing/three.ts';

declare global {
  interface Window {
    /** Set by ensureThree(): the app's Three.js instance, for page code. */
    __pvThree?: typeof import('three');
  }
}

/**
 * Makes the app's Three.js available to page code as `window.__pvThree`, in every Playwright project:
 * from the test feature when the page was opened with `testFeature: true` (dev server and built app),
 * otherwise from THREE_MODULE_URL (dev server only; on the built app this throws, so open the page
 * with `testFeature: true`).
 *
 *   await openModel(page, 'fixture-two-boxes', { testFeature: true });
 *   await ensureThree(page);
 *   await page.evaluate(() => {
 *     const THREE = window.__pvThree!;
 *     window.__pv!.viewport.setClipping([new THREE.Plane(new THREE.Vector3(-1, 0, 0), 20)]);
 *   });
 */
export async function ensureThree(page: Page): Promise<void> {
  await page.evaluate(async (url) => {
    if (window.__pvThree) return;
    const fromFeature = (window as { __pvTestFeature?: { THREE?: typeof import('three') } }).__pvTestFeature?.THREE;
    if (fromFeature) {
      window.__pvThree = fromFeature;
      return;
    }
    try {
      window.__pvThree = ((await import(/* @vite-ignore */ url)) as { THREE: typeof import('three') }).THREE;
    } catch {
      throw new Error('Three.js is not reachable from this page: open it with { testFeature: true } (needed on the built app).');
    }
  }, THREE_MODULE_URL);
}
