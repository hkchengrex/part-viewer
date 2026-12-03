// Open recent and Close model (agent H). Untagged tests run in the `static` project on the fixtures
// with an intercepted index.json; @mock tests run in api mode on the kit's API mock.

import type { Page } from '@playwright/test';
import type { ModelListEntry } from '../../shared/types';
import { openApp, screenshot, whenReady } from './support/helpers';
import { expect, test } from './support/mockFixture';

const AREA = 'recent';
const REMOVE = 'Remove from the viewer';

function twelveEntries(): ModelListEntry[] {
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 9, 0, 0)).toISOString();
  const fake = [
    'gear rack',
    'pinion housing',
    'cable clip',
    'lamp shade',
    'spool holder',
    'drawer handle',
    'sensor bracket',
    'hinge pin',
    'battery cover',
    'knob',
  ].map<ModelListEntry>((title, i) => ({
    id: `${title.replace(/ /g, '-')}-0000000${i}`,
    title,
    kind: i % 3 === 0 ? 'mesh' : 'cad',
    origin: i % 3 === 0 ? 'mesh' : i % 2 ? 'upload' : 'link',
    opened_at: day(1 + i),
  }));
  // Listed out of order on purpose: the menu sorts newest first.
  return [
    ...fake.slice(5),
    { id: 'fixture-extras', title: 'fixture extras', kind: 'cad', origin: 'link', opened_at: day(20) },
    ...fake.slice(0, 5),
    { id: 'fixture-two-boxes', title: 'fixture two boxes', kind: 'cad', origin: 'link', opened_at: day(25) },
  ];
}

async function interceptIndex(page: Page, entries: ModelListEntry[]): Promise<void> {
  await page.route('**/fixtures/index.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(entries) }),
  );
}

const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const itemTitles = (page: Page) => page.getByRole('menu').locator('.pv-menu-item-label').allTextContents();

test.describe('static mode', () => {
  test('the Models menu lists entries newest first with tags, filters them, and has no remove buttons', async ({ page }) => {
    await interceptIndex(page, twelveEntries());
    await openApp(page, '#/');
    await expect(page.getByRole('button', { name: 'Open recent' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Models' }).click();
    const menu = page.getByRole('menu', { name: 'Models' });
    await expect(menu).toBeVisible();
    await expect(menuItems(page)).toHaveCount(12);
    const titles = await itemTitles(page);
    expect(titles.slice(0, 3)).toEqual(['fixture two boxes', 'fixture extras', 'knob']);
    expect(titles[11]).toBe('gear rack');
    // Kind tags; the origin and the opening time belong to the author's viewer, not a published site.
    await expect(menu.locator('.pv-tag', { hasText: /^CAD$/ })).toHaveCount(8);
    await expect(menu.locator('.pv-tag', { hasText: /^mesh$/ })).toHaveCount(4);
    await expect(menu.getByText(/Opened /)).toHaveCount(0);
    await expect(menu.getByRole('button', { name: REMOVE })).toHaveCount(0);
    await screenshot(page, AREA, 'static-menu');

    const filter = menu.getByRole('searchbox', { name: 'Filter models' });
    await filter.fill('FIXTURE');
    await expect(menuItems(page)).toHaveCount(2);
    await filter.fill('pin');
    expect(await itemTitles(page)).toEqual(['hinge pin', 'pinion housing']);
    await filter.fill('nothing like this');
    await expect(menuItems(page)).toHaveCount(0);
    await expect(menu.getByText('No model matches the filter.')).toBeVisible();
    await screenshot(page, AREA, 'static-menu-filtered');
  });

  test('clicking an entry opens it; Close model returns to the empty start page', async ({ page }) => {
    await interceptIndex(page, twelveEntries());
    await openApp(page, '#/');
    const close = page.getByRole('button', { name: 'Close model' });
    await expect(close).toBeDisabled();
    await page.getByRole('button', { name: 'Models' }).click();
    await menuItems(page).filter({ hasText: 'fixture extras' }).click();
    await whenReady(page);
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-extras');
    expect(new URL(page.url()).hash).toBe('#/m/fixture-extras');
    await screenshot(page, AREA, 'static-opened');

    await expect(close).toBeEnabled();
    await close.click();
    await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().status)).toBe('empty');
    expect(await page.evaluate(() => window.__pv!.store.getState().model)).toBeNull();
    expect(new URL(page.url()).hash).toBe('#/');
    await expect(page.locator('[data-status="empty"]')).toBeVisible();
    await expect(close).toBeDisabled();
    await screenshot(page, AREA, 'static-closed');
  });

  test('a refusing leave guard keeps the model open on Close model and on choosing another entry', async ({ page }) => {
    await interceptIndex(page, twelveEntries());
    await openApp(page, '#/m/fixture-two-boxes');
    await whenReady(page);
    // The same module instance the app uses: the dev server serves it at this URL.
    await page.evaluate(async () => {
      const leave = (await import(/* @vite-ignore */ '/src/contract/leave.ts' as string)) as typeof import('../src/contract/leave');
      (window as unknown as { __asked: number }).__asked = 0;
      leave.registerLeaveGuard(() => {
        (window as unknown as { __asked: number }).__asked++;
        return false;
      });
    });
    const asked = () => page.evaluate(() => (window as unknown as { __asked: number }).__asked);

    await page.getByRole('button', { name: 'Close model' }).click();
    await expect.poll(asked).toBe(1);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-two-boxes');
    expect(await page.evaluate(() => window.__pv!.store.getState().status)).toBe('ready');
    expect(new URL(page.url()).hash).toBe('#/m/fixture-two-boxes');

    await page.getByRole('button', { name: 'Models' }).click();
    await menuItems(page).filter({ hasText: 'fixture extras' }).click();
    await expect.poll(asked).toBe(2);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe('fixture-two-boxes');
    expect(new URL(page.url()).hash).toBe('#/m/fixture-two-boxes');
    await screenshot(page, AREA, 'static-leave-refused');
  });

  test('more than 20 entries: Show all reveals the rest', async ({ page }) => {
    const many: ModelListEntry[] = Array.from({ length: 23 }, (_, i) => ({
      id: `part-${i}-00000000`,
      title: `part ${String(i).padStart(2, '0')}`,
      kind: 'cad',
      origin: 'link',
      opened_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    }));
    await interceptIndex(page, many);
    await openApp(page, '#/');
    await page.getByRole('button', { name: 'Models' }).click();
    await expect(menuItems(page)).toHaveCount(21);
    const showAll = menuItems(page).filter({ hasText: 'Show all (3 more)' });
    await showAll.click();
    await expect(menuItems(page)).toHaveCount(23);
    expect((await itemTitles(page)).at(-1)).toBe('part 00');
  });
});

test.describe('api mode', () => {
  test('an empty registry shows the empty state @mock', async ({ page, mockApi }) => {
    expect(mockApi.listModels()).toEqual([]);
    await openApp(page, '#/');
    await page.getByRole('button', { name: 'Open recent' }).click();
    const menu = page.getByRole('menu', { name: 'Open recent' });
    await expect(menu.getByText('Nothing opened yet. Drop files to open a model.')).toBeVisible();
    await expect(menuItems(page)).toHaveCount(0);
    await screenshot(page, AREA, 'mock-empty');
  });

  test('a model added to the registry appears when the menu opens again @mock', async ({ page, mockApi }) => {
    await openApp(page, '#/');
    const trigger = page.getByRole('button', { name: 'Open recent' });
    await trigger.click();
    await expect(page.getByRole('menu').getByText('Nothing opened yet. Drop files to open a model.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    mockApi.addModel({ title: 'gear rack', origin: 'upload', openedAt: new Date(Date.now() - 3 * 3600_000).toISOString() });
    mockApi.addModel({ title: 'saved lamp', kind: 'mesh', origin: 'mesh' });
    await trigger.click();
    await expect(menuItems(page)).toHaveCount(2);
    expect(await itemTitles(page)).toEqual(['saved lamp', 'gear rack']);
    const first = menuItems(page).first();
    await expect(first.locator('.pv-tag')).toHaveText(['mesh', 'saved']);
    await expect(first).toContainText('Opened just now');
    const second = menuItems(page).nth(1);
    await expect(second.locator('.pv-tag')).toHaveText(['CAD', 'dropped']);
    await expect(second).toContainText('Opened 3 hours ago');
    await expect(page.getByRole('menu').getByRole('button', { name: REMOVE })).toHaveCount(2);
    await screenshot(page, AREA, 'mock-list');
  });

  test('opening a model refreshes the list and moves it to the top @mock', async ({ page, mockApi }) => {
    const older = mockApi.addModel({ title: 'older part', openedAt: '2026-11-01T00:00:00.000Z' });
    mockApi.addModel({ title: 'newer part', openedAt: '2026-11-20T00:00:00.000Z' });
    await openApp(page, '#/');
    await page.getByRole('button', { name: 'Open recent' }).click();
    expect(await itemTitles(page)).toEqual(['newer part', 'older part']);
    await menuItems(page).filter({ hasText: 'older part' }).click();
    await whenReady(page);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe(older);
    // The list was fetched again after the model opened (the server moved it to the top).
    await expect.poll(() => mockApi.requestsTo('GET', '/api/models').length).toBeGreaterThanOrEqual(2);
    await page.getByRole('button', { name: 'Open recent' }).click();
    await expect.poll(() => itemTitles(page)).toEqual(['older part', 'newer part']);
  });

  test('remove asks first, sends deleteModel, and closes the model when it is the open one @mock', async ({ page, mockApi }) => {
    const linked = mockApi.addModel({ title: 'linked bracket', origin: 'link', openedAt: '2026-11-01T00:00:00.000Z' });
    const dropped = mockApi.addModel({ title: 'dropped lid', origin: 'upload', openedAt: '2026-11-02T00:00:00.000Z' });
    await openApp(page, `#/m/${dropped}`);
    await whenReady(page);

    // A linked model that is not open.
    await page.getByRole('button', { name: 'Open recent' }).click();
    await menuItems(page).filter({ hasText: 'linked bracket' }).locator('..').getByRole('button', { name: REMOVE }).click();
    let dialog = page.getByRole('dialog', { name: 'Remove "linked bracket"?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("This deletes the viewer's copy of the model and its saved assembly.");
    await expect(dialog).toContainText('The CAD file itself is never touched.');
    await expect(dialog).not.toContainText('will be closed');
    await screenshot(page, AREA, 'mock-remove-linked');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(mockApi.requestsTo('DELETE', `/api/models/${linked}`)).toHaveLength(0);

    // The dropped model, which is open.
    await page.getByRole('button', { name: 'Open recent' }).click();
    await menuItems(page).filter({ hasText: 'dropped lid' }).locator('..').getByRole('button', { name: REMOVE }).click();
    dialog = page.getByRole('dialog', { name: 'Remove "dropped lid"?' });
    await expect(dialog).toContainText('it is gone from the viewer afterwards');
    await expect(dialog).toContainText('drop its files again');
    await expect(dialog).toContainText('The model is open now and will be closed.');
    await screenshot(page, AREA, 'mock-remove-open');
    await dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(dialog).toHaveCount(0);
    expect(mockApi.requestsTo('DELETE', `/api/models/${dropped}`)).toHaveLength(1);
    expect(mockApi.hasModel(dropped)).toBe(false);
    await expect.poll(() => page.evaluate(() => window.__pv!.store.getState().status)).toBe('empty');
    expect(new URL(page.url()).hash).toBe('#/');

    await page.getByRole('button', { name: 'Open recent' }).click();
    expect(await itemTitles(page)).toEqual(['linked bracket']);
    await screenshot(page, AREA, 'mock-after-remove');

    // Removing a model that is not open leaves the open model alone.
    await page.keyboard.press('Escape');
    await page.evaluate((id) => (window.location.hash = `#/m/${id}`), linked);
    await whenReady(page);
    const other = mockApi.addModel({ title: 'spare knob', origin: 'mesh', kind: 'mesh' });
    await page.getByRole('button', { name: 'Open recent' }).click();
    await menuItems(page).filter({ hasText: 'spare knob' }).locator('..').getByRole('button', { name: REMOVE }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(mockApi.hasModel(other)).toBe(false);
    expect(await page.evaluate(() => window.__pv!.store.getState().model?.id)).toBe(linked);
  });

  test('a failed remove keeps the dialog open with the reason @mock', async ({ page, mockApi }) => {
    mockApi.addModel({ title: 'stubborn part' });
    await page.route('**/api/models/stubborn*', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The model folder is in use.' }) })
        : route.fallback(),
    );
    await openApp(page, '#/');
    await page.getByRole('button', { name: 'Open recent' }).click();
    await page.getByRole('menu').getByRole('button', { name: REMOVE }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('dialog')).toContainText('The model folder is in use.');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Open recent' }).click();
    await expect(menuItems(page)).toHaveCount(1);
  });
});
