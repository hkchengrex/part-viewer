// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../contract/api';
import type { ApiClient, ModelListEntry } from '../../contract/api';
import { clearLeaveGuards, registerLeaveGuard } from '../../contract/leave';
import { createTestStore } from '../../testing';
import { closeOpenModel, openEntry, removeEntry } from './actions';
import { createRecentStore } from './store';

const entry = (id: string): ModelListEntry => ({ id, title: id, kind: 'cad', origin: 'link', opened_at: '2026-12-01T00:00:00.000Z' });

function fakeClient(): ApiClient {
  const base = createApiClient({ source: { mode: 'api' }, fetch: () => Promise.reject(new Error('no network')) });
  return {
    ...base,
    listModels: vi.fn(async () => [entry('fixture-two-boxes'), entry('fixture-extras')]),
    deleteModel: vi.fn(async () => {}),
  };
}

async function setup() {
  const store = createTestStore();
  const client = fakeClient();
  const recent = createRecentStore(client);
  await recent.getState().refresh();
  return { store, client, recent };
}

beforeEach(() => {
  window.location.hash = '#/m/fixture-two-boxes';
});

afterEach(() => {
  clearLeaveGuards();
});

describe('a refusing leave guard', () => {
  beforeEach(() => {
    registerLeaveGuard(() => false);
  });

  it('keeps the model open on Close model', async () => {
    const { store } = await setup();
    expect(await closeOpenModel(store)).toBe(false);
    expect(store.callsTo('closeModel')).toHaveLength(0);
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    expect(window.location.hash).toBe('#/m/fixture-two-boxes');
  });

  it('keeps the model open when another entry is chosen', async () => {
    const { store } = await setup();
    expect(await openEntry(store, 'fixture-extras')).toBe(false);
    expect(window.location.hash).toBe('#/m/fixture-two-boxes');
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
  });

  it('removes nothing when the open model is removed', async () => {
    const { store, client, recent } = await setup();
    expect(await removeEntry(store, recent, 'fixture-two-boxes')).toBe('stayed');
    expect(client.deleteModel).not.toHaveBeenCalled();
    expect(recent.getState().entries).toHaveLength(2);
    expect(store.callsTo('closeModel')).toHaveLength(0);
    expect(window.location.hash).toBe('#/m/fixture-two-boxes');
  });

  it('is not asked for a model that is not open, nor for choosing the open model again', async () => {
    const { store, client, recent } = await setup();
    expect(await removeEntry(store, recent, 'fixture-extras')).toBe('removed');
    expect(client.deleteModel).toHaveBeenCalledWith('fixture-extras');
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    expect(await openEntry(store, 'fixture-two-boxes')).toBe(true);
  });

  it('is not asked when nothing is open', async () => {
    const store = createTestStore({ fixture: null });
    window.location.hash = '#/';
    expect(await openEntry(store, 'fixture-extras')).toBe(true);
    expect(window.location.hash).toBe('#/m/fixture-extras');
  });
});

describe('an agreeing leave guard', () => {
  let asked: number;
  beforeEach(() => {
    asked = 0;
    registerLeaveGuard(() => {
      asked++;
      return Promise.resolve(true);
    });
  });

  it('lets Close model close the model and go home', async () => {
    const { store } = await setup();
    expect(await closeOpenModel(store)).toBe(true);
    expect(asked).toBe(1);
    expect(store.callsTo('closeModel')).toHaveLength(1);
    expect(store.getState().model).toBeNull();
    expect(window.location.hash).toBe('#/');
  });

  it('lets another entry open', async () => {
    const { store } = await setup();
    expect(await openEntry(store, 'fixture-extras')).toBe(true);
    expect(asked).toBe(1);
    expect(window.location.hash).toBe('#/m/fixture-extras');
  });

  it('lets the open model be removed and closed', async () => {
    const { store, client, recent } = await setup();
    expect(await removeEntry(store, recent, 'fixture-two-boxes')).toBe('removed');
    expect(asked).toBe(1);
    expect(client.deleteModel).toHaveBeenCalledWith('fixture-two-boxes');
    expect(recent.getState().entries.map((e) => e.id)).toEqual(['fixture-extras']);
    expect(store.getState().model).toBeNull();
    expect(window.location.hash).toBe('#/');
  });
});
