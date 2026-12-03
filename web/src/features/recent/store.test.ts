import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from '../../contract/api';
import type { ApiClient, ModelListEntry } from '../../contract/api';
import { createTestStore } from '../../testing';
import { attachRecent } from './attach';
import { createRecentStore } from './store';

const entry = (id: string): ModelListEntry => ({ id, title: id, kind: 'cad', origin: 'link', opened_at: '2026-12-01T00:00:00.000Z' });

function fakeClient(list: ModelListEntry[], opts: { canWrite?: boolean } = {}): ApiClient & { deleted: string[] } {
  const base = createApiClient({ source: { mode: 'api' }, fetch: () => Promise.reject(new Error('no network')) });
  const deleted: string[] = [];
  return {
    ...base,
    canWrite: opts.canWrite ?? true,
    deleted,
    listModels: vi.fn(async () => list.filter((e) => !deleted.includes(e.id))),
    deleteModel: vi.fn(async (id: string) => {
      if (!list.some((e) => e.id === id)) throw new ApiError(404, 'Model not found.');
      deleted.push(id);
    }),
  };
}

describe('recent store', () => {
  it('loads the list and removes entries through the client', async () => {
    const client = fakeClient([entry('a'), entry('b')]);
    const recent = createRecentStore(client);
    expect(recent.getState().loading).toBe(true);
    await recent.getState().refresh();
    expect(recent.getState().entries.map((e) => e.id)).toEqual(['a', 'b']);
    await recent.getState().remove('a');
    expect(client.deleted).toEqual(['a']);
    expect(recent.getState().entries.map((e) => e.id)).toEqual(['b']);
  });

  it('keeps the entry and rejects when removing fails', async () => {
    const client = fakeClient([entry('a')]);
    const recent = createRecentStore(client);
    await recent.getState().refresh();
    await expect(recent.getState().remove('zzz')).rejects.toThrow('Model not found.');
    expect(recent.getState().entries).toHaveLength(1);
  });

  it('reports a list that cannot be loaded', async () => {
    const client = { ...fakeClient([]), listModels: () => Promise.reject(new ApiError(0, 'The viewer server could not be reached.')) };
    const recent = createRecentStore(client);
    await recent.getState().refresh();
    expect(recent.getState().error).toBe('The viewer server could not be reached.');
    expect(recent.getState().loading).toBe(false);
  });

  it('lets only the latest refresh write the list', async () => {
    let resolveFirst: (v: ModelListEntry[]) => void = () => {};
    let call = 0;
    const client = {
      ...fakeClient([]),
      listModels: () => (++call === 1 ? new Promise<ModelListEntry[]>((r) => (resolveFirst = r)) : Promise.resolve([entry('new')])),
    };
    const recent = createRecentStore(client);
    const first = recent.getState().refresh();
    await recent.getState().refresh();
    resolveFirst([entry('stale')]);
    await first;
    expect(recent.getState().entries.map((e) => e.id)).toEqual(['new']);
  });
});

describe('attachRecent', () => {
  it('refreshes the list each time a model finishes opening', async () => {
    const client = fakeClient([entry('a')]);
    const recent = createRecentStore(client);
    const store = createTestStore({ fixture: null });
    const dispose = attachRecent({ store, client, recent, isHome: () => true, openInstead: vi.fn() });
    expect(client.listModels).toHaveBeenCalledTimes(0);
    await store.getState().openModel('fixture-two-boxes');
    expect(client.listModels).toHaveBeenCalledTimes(1);
    store.getState().setSelected('Lid');
    expect(client.listModels).toHaveBeenCalledTimes(1);
    await store.getState().openModel('fixture-extras');
    expect(client.listModels).toHaveBeenCalledTimes(2);
    dispose();
    await store.getState().openModel('fixture-two-boxes');
    expect(client.listModels).toHaveBeenCalledTimes(2);
  });

  it('opens the only model of a static bundle from the start page', async () => {
    const client = fakeClient([entry('only')], { canWrite: false });
    const recent = createRecentStore(client);
    const openInstead = vi.fn();
    const dispose = attachRecent({ store: createTestStore({ fixture: null }), client, recent, isHome: () => true, openInstead });
    await vi.waitFor(() => expect(openInstead).toHaveBeenCalledWith('only'));
    dispose();
  });

  it('does not open anything with two models, or away from the start page', async () => {
    const openInstead = vi.fn();
    const two = fakeClient([entry('a'), entry('b')], { canWrite: false });
    const r1 = createRecentStore(two);
    attachRecent({ store: createTestStore({ fixture: null }), client: two, recent: r1, isHome: () => true, openInstead })();
    await r1.getState().refresh();
    const one = fakeClient([entry('a')], { canWrite: false });
    const r2 = createRecentStore(one);
    const d = attachRecent({ store: createTestStore({ fixture: null }), client: one, recent: r2, isHome: () => false, openInstead });
    await vi.waitFor(() => expect(r2.getState().loading).toBe(false));
    await new Promise((r) => setTimeout(r, 0));
    expect(openInstead).not.toHaveBeenCalled();
    d();
  });

  it('never opens a model on its own in api mode', async () => {
    const client = fakeClient([entry('only')]);
    const recent = createRecentStore(client);
    const openInstead = vi.fn();
    attachRecent({ store: createTestStore({ fixture: null }), client, recent, isHome: () => true, openInstead })();
    await new Promise((r) => setTimeout(r, 0));
    expect(openInstead).not.toHaveBeenCalled();
    expect(client.listModels).not.toHaveBeenCalled();
  });
});
