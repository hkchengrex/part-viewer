// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestStore } from '../testing/testStore';
import type { TestStore } from '../testing/testStore';
import { RouteController, parseHash, routeHash } from './router';

describe('parseHash and routeHash', () => {
  it('reads the three routes and treats anything else as the start page', () => {
    expect(parseHash('')).toEqual({ kind: 'home' });
    expect(parseHash('#/')).toEqual({ kind: 'home' });
    expect(parseHash('#/local')).toEqual({ kind: 'local' });
    expect(parseHash('#/m/fixture-two-boxes')).toEqual({ kind: 'model', id: 'fixture-two-boxes' });
    expect(parseHash('#/m/a%20b/')).toEqual({ kind: 'model', id: 'a b' });
    expect(parseHash('#/m/%E0%A4')).toEqual({ kind: 'home' });
    expect(parseHash('#/other')).toEqual({ kind: 'home' });
    expect(parseHash('#/m/')).toEqual({ kind: 'home' });
  });

  it('writes canonical hashes', () => {
    expect(routeHash({ kind: 'home' })).toBe('#/');
    expect(routeHash({ kind: 'local' })).toBe('#/local');
    expect(routeHash({ kind: 'model', id: 'a b' })).toBe('#/m/a%20b');
  });
});

describe('RouteController', () => {
  let store: TestStore;
  let router: RouteController;

  beforeEach(() => {
    history.replaceState(null, '', '#/');
    store = createTestStore({ fixture: null });
    router = new RouteController(store);
  });
  afterEach(() => router.dispose());

  it('a model route opens the model; the start page closes it', () => {
    history.replaceState(null, '', '#/m/fixture-two-boxes');
    router.sync();
    expect(store.callsTo('openModel')).toEqual([['fixture-two-boxes']]);
    expect(store.getState().status).toBe('ready');
    expect(router.route).toEqual({ kind: 'model', id: 'fixture-two-boxes' });
    // Syncing again does not reopen.
    router.sync();
    expect(store.callsTo('openModel')).toHaveLength(1);
    router.navigate({ kind: 'home' });
    expect(location.hash).toBe('#/');
    expect(store.callsTo('closeModel')).toHaveLength(1);
    expect(store.getState().status).toBe('empty');
  });

  it('an unknown hash becomes #/ without a new history entry', () => {
    const length = history.length;
    history.replaceState(null, '', '#/nonsense');
    router.sync();
    expect(location.hash).toBe('#/');
    expect(history.length).toBe(length);
  });

  it('follows the store: a local model shows #/local, closing shows #/', async () => {
    const notified: string[] = [];
    router.subscribe(() => notified.push(router.getSnapshot().kind));
    const model = store.getState().model ?? (await import('../testing/fixtures')).fixtureModel('fixture-extras');
    await store.getState().openLocalModel(model, new ArrayBuffer(0));
    expect(location.hash).toBe('#/local');
    store.getState().closeModel();
    expect(location.hash).toBe('#/');
    expect(notified).toEqual(['local', 'home']);
  });

  it('follows a local model that becomes ready in a later update than the one that set it', async () => {
    const model = (await import('../testing/fixtures')).fixtureModel('fixture-extras');
    store.setState({ model, source: 'local', status: 'loading' });
    expect(location.hash).toBe('#/');
    store.setState({ status: 'ready' });
    expect(location.hash).toBe('#/local');
    expect(router.route).toEqual({ kind: 'local' });
  });

  it('follows the store when a feature opens a served model', async () => {
    router.sync();
    await store.getState().openModel('fixture-extras');
    expect(location.hash).toBe('#/m/fixture-extras');
    expect(router.route).toEqual({ kind: 'model', id: 'fixture-extras' });
  });
});
