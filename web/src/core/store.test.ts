import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model } from '@shared/types';
import { ApiError } from '../contract/api';
import type { ApiClient } from '../contract/api';
import { fixtureModel } from '../testing/fixtures';
import type { FixtureId } from '../testing/fixtures';
import { createInternalStore } from './store';

const ROOT = resolve(import.meta.dirname, '../../..');

function glbBytes(id: FixtureId): ArrayBuffer {
  const b = readFileSync(resolve(ROOT, 'fixtures', id, 'model.glb'));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

/** An API client over the fixtures. `exporting` lists ids that answer 202 and then poll `polls` times. */
function fakeApi(opts: { exporting?: Record<string, number>; fail?: Record<string, ApiError>; delay?: Record<string, Promise<void>> } = {}) {
  const polls = { ...(opts.exporting ?? {}) };
  const started = new Set<string>();
  const client: ApiClient = {
    canWrite: true,
    listModels: async () => [],
    openPath: async () => ({ id: 'x' }),
    upload: async () => ({ id: 'x' }),
    saveMesh: async () => ({ id: 'x' }),
    async getModel(id) {
      await opts.delay?.[id];
      if (opts.fail?.[id]) throw opts.fail[id];
      if (id in polls && !started.has(id)) {
        started.add(id);
        return { state: 'exporting' };
      }
      return { state: 'ready', model: fixtureModel(id as FixtureId) };
    },
    async getStatus(id) {
      if (polls[id] > 0) {
        polls[id]--;
        return { state: 'exporting' };
      }
      return { state: 'ready' };
    },
    glbUrl: (id, fp) => `/data/${id}/model.glb?v=${fp}`,
    putAssembly: async (_id, assembly) => ({ assembly, warnings: [] }),
    deleteAssembly: async () => ({ assembly: null, warnings: [] }),
    deleteModel: async () => {},
  };
  return client;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const id = /\/data\/([^/]+)\/model\.glb/.exec(url)?.[1] as FixtureId | undefined;
      if (!id) return new Response(null, { status: 404 });
      return new Response(glbBytes(id), { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('core store', () => {
  it('opens a model: loading, then ready with the model, geometry and the assembly hidden parts', async () => {
    const store = createInternalStore(fakeApi());
    const statuses: string[] = [];
    store.subscribe((s) => statuses.push(s.status));
    const p = store.getState().openModel('fixture-extras');
    expect(store.getState().status).toBe('loading');
    await p;
    const s = store.getState();
    expect(s.status).toBe('ready');
    expect(s.source).toBe('server');
    expect(s.model?.id).toBe('fixture-extras');
    expect(s.geometry?.parts.length).toBe(s.model?.parts.length);
    expect([...s.hidden]).toEqual(s.model?.assembly?.hidden_parts ?? []);
    expect(s.hidden.size).toBeGreaterThan(0);
    expect(statuses[0]).toBe('loading');
    expect(statuses.at(-1)).toBe('ready');
  });

  it('model and geometry arrive (for the viewport to build and pose) before the status turns ready', async () => {
    const store = createInternalStore(fakeApi());
    const seen: { status: string; model: boolean; geometry: boolean }[] = [];
    store.subscribe((s) => seen.push({ status: s.status, model: s.model !== null, geometry: s.geometry !== null }));
    await store.getState().openModel('fixture-two-boxes');
    const firstReady = seen.findIndex((x) => x.status === 'ready');
    expect(firstReady).toBeGreaterThan(0);
    expect(seen[firstReady - 1]).toEqual({ status: 'loading', model: true, geometry: true });
  });

  it('shows exporting on a 202 and polls until the export is done', async () => {
    const store = createInternalStore(fakeApi({ exporting: { 'fixture-two-boxes': 1 } }));
    const statuses: string[] = [];
    store.subscribe((s) => statuses.push(s.status));
    await store.getState().openModel('fixture-two-boxes');
    expect(statuses).toContain('exporting');
    expect(store.getState().status).toBe('ready');
  }, 10_000);

  it('a failed load is status error with the server message', async () => {
    const store = createInternalStore(fakeApi({ fail: { bad: new ApiError(500, 'FreeCAD could not open the file.') } }));
    await store.getState().openModel('bad');
    expect(store.getState().status).toBe('error');
    expect(store.getState().error).toBe('FreeCAD could not open the file.');
    expect(store.getState().model).toBeNull();
  });

  it('a GLB that cannot be fetched is an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const store = createInternalStore(fakeApi());
    await store.getState().openModel('fixture-two-boxes');
    expect(store.getState().status).toBe('error');
    expect(store.getState().error).toMatch(/HTTP 404/);
  });

  it('a later open wins over an earlier one that finishes last', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const store = createInternalStore(fakeApi({ delay: { 'fixture-extras': slow } }));
    const first = store.getState().openModel('fixture-extras');
    await store.getState().openModel('fixture-two-boxes');
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    release();
    await first;
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    expect(store.getState().status).toBe('ready');
  });

  it('closeModel during a load leaves the store empty', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const store = createInternalStore(fakeApi({ delay: { 'fixture-two-boxes': slow } }));
    const p = store.getState().openModel('fixture-two-boxes');
    store.getState().closeModel();
    release();
    await p;
    expect(store.getState().status).toBe('empty');
    expect(store.getState().model).toBeNull();
  });

  it('open, reload and close reset the view fields and increment loadSeq', async () => {
    const store = createInternalStore(fakeApi());
    await store.getState().openModel('fixture-two-boxes');
    const dirty = () => {
      const s = store.getState();
      s.setHidden('Lid', true);
      s.setIsolated('Base');
      s.setSelected('Base');
      s.setHovered('Lid');
      s.setViewState({ explode: 0.5 });
      s.setAssemblyOverride(s.model!.assembly);
      s.setTool('measure');
    };
    const expectClean = () => {
      const s = store.getState();
      expect(s.hidden.has('Lid')).toBe(false);
      expect(s.isolated).toBeNull();
      expect(s.selected).toBeNull();
      expect(s.hovered).toBeNull();
      expect(s.view.explode).toBe(0);
      expect(s.assemblyOverride).toBeNull();
      expect(s.tool).toBeNull();
    };
    dirty();
    let seq = store.getState().loadSeq;
    await store.getState().reloadModel();
    expectClean();
    expect(store.getState().loadSeq).toBe(seq + 1);
    expect(store.getState().model?.id).toBe('fixture-two-boxes');

    dirty();
    seq = store.getState().loadSeq;
    store.getState().closeModel();
    expectClean();
    expect(store.getState().status).toBe('empty');
    expect(store.getState().source).toBeNull();
    expect(store.getState().loadSeq).toBe(seq + 1);
    // Nothing to reload after close.
    await store.getState().reloadModel();
    expect(store.getState().status).toBe('empty');
  });

  it('opens a local model from memory and reloads it', async () => {
    const store = createInternalStore(fakeApi());
    const model: Model = fixtureModel('fixture-two-boxes');
    const p = store.getState().openLocalModel(model, glbBytes('fixture-two-boxes'));
    expect(store.getState().status).toBe('loading');
    await p;
    expect(store.getState().status).toBe('ready');
    expect(store.getState().source).toBe('local');
    await store.getState().reloadModel();
    expect(store.getState().source).toBe('local');
    expect(store.getState().status).toBe('ready');
  });

  it('a GLB without geometry for a part is an error', async () => {
    const store = createInternalStore(fakeApi());
    const model = fixtureModel('fixture-two-boxes');
    model.parts.push({ ...model.parts[0], id: 'Missing' });
    await store.getState().openLocalModel(model, glbBytes('fixture-two-boxes'));
    expect(store.getState().status).toBe('error');
    expect(store.getState().error).toMatch(/Missing/);
  });

  it('setters change only what they name; setTool ends the hover', async () => {
    const store = createInternalStore(fakeApi());
    await store.getState().openModel('fixture-two-boxes');
    const s = store.getState();
    s.setHidden('Lid', true);
    expect(store.getState().hidden.has('Lid')).toBe(true);
    const before = store.getState().hidden;
    s.setHidden('Lid', true);
    expect(store.getState().hidden).toBe(before);
    s.setHovered('Base');
    s.setTool('measure');
    expect(store.getState().hovered).toBeNull();
    expect(store.getState().tool).toBe('measure');
    s.setViewState({ explode: 0.25 });
    expect(store.getState().view.explode).toBe(0.25);
    const override = { ...store.getState().model!.assembly! };
    s.setAssemblyOverride(override);
    expect(store.getState().effectiveAssembly()).toBe(override);
    s.setAssemblyOverride(null);
    expect(store.getState().effectiveAssembly()).toBe(store.getState().model!.assembly);
  });

  it('a newer open during an export abandons the older one: it stops polling and never replaces the newer model', async () => {
    const api = fakeApi({ exporting: { 'fixture-extras': 3 } });
    const statusCalls: string[] = [];
    const getStatus = api.getStatus.bind(api);
    api.getStatus = async (id) => {
      statusCalls.push(id);
      return getStatus(id);
    };
    const store = createInternalStore(api);
    const models: (string | undefined)[] = [];
    store.subscribe((s) => models.push(s.model?.id));
    const first = store.getState().openModel('fixture-extras');
    await vi.waitFor(() => expect(store.getState().status).toBe('exporting'));
    await store.getState().openModel('fixture-two-boxes');
    await first;
    await new Promise((r) => setTimeout(r, 1200));
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    expect(models.filter((m) => m === 'fixture-extras')).toEqual([]);
    expect(statusCalls.length).toBeLessThanOrEqual(1);
  }, 10_000);

  it('closing during an export stops the polling', async () => {
    const api = fakeApi({ exporting: { 'fixture-extras': 5 } });
    let polls = 0;
    const getStatus = api.getStatus.bind(api);
    api.getStatus = async (id) => {
      polls++;
      return getStatus(id);
    };
    const store = createInternalStore(api);
    const p = store.getState().openModel('fixture-extras');
    await vi.waitFor(() => expect(store.getState().status).toBe('exporting'));
    store.getState().closeModel();
    await p;
    const after = polls;
    await new Promise((r) => setTimeout(r, 1200));
    expect(polls).toBe(after);
    expect(store.getState().status).toBe('empty');
  }, 10_000);

  it('a failed export leaves status error; reloadModel asks for the model again', async () => {
    let calls = 0;
    const api = fakeApi();
    api.getModel = async () => {
      calls++;
      throw new ApiError(500, 'The file holds no solid shape');
    };
    const store = createInternalStore(api);
    await store.getState().openModel('broken');
    expect(store.getState()).toMatchObject({ status: 'error', error: 'The file holds no solid shape', model: null });
    await store.getState().reloadModel();
    expect(calls).toBe(2);
    expect(store.getState().status).toBe('error');
  });
});
