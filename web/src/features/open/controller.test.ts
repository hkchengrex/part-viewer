import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../contract/api';
import { ApiError } from '../../contract/api';
import { clearLeaveGuards, registerLeaveGuard } from '../../contract/leave';
import { createTestStore } from '../../testing';
import type { Assembly, Model } from '@shared/types';
import { REFUSE_UNSUPPORTED } from '@shared/inputSet';
import { STATIC_CAD_MESSAGE } from './classify';
import {
  PROGRESS_UPLOAD,
  TITLE_UPLOAD_FAILED,
  applyImportSettings,
  confirmAssembly,
  openFiles,
  saveLocalModel,
} from './controller';
import type { OpenDeps } from './controller';
import { createOpenStore } from './state';

const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../e2e/assets');
const file = (name: string) => new File([readFileSync(join(assets, name))], name);

function fakeApi(canWrite: boolean, overrides: Partial<ApiClient> = {}): ApiClient {
  const no = () => Promise.reject(new Error('not expected'));
  return {
    canWrite,
    listModels: no,
    openPath: no,
    upload: vi.fn(async () => ({ id: 'part-1234abcd' })),
    saveMesh: vi.fn(async (model: Model) => ({ id: model.id })),
    getModel: no,
    getStatus: no,
    glbUrl: (id, fp) => `/data/${id}/model.glb?v=${fp}`,
    putAssembly: vi.fn(async (_id: string, a: Assembly) => ({ assembly: a, warnings: [] })),
    deleteAssembly: no,
    deleteModel: no,
    ...overrides,
  };
}

function setup(opts: { canWrite?: boolean; fixture?: 'fixture-two-boxes' | null; api?: Partial<ApiClient> } = {}) {
  const store = createTestStore({ fixture: opts.fixture === undefined ? null : opts.fixture });
  const api = fakeApi(opts.canWrite ?? true, opts.api);
  const open = createOpenStore();
  const navigate = vi.fn();
  const deps: OpenDeps = { store, api, open, navigate, yieldToPage: () => Promise.resolve() };
  return { store, api, open, navigate, deps };
}

describe('opening files', () => {
  it('opens a mesh set at once, with no dialog, and names ignored files afterwards', async () => {
    const { store, open, deps } = setup();
    await openFiles([file('box.stl'), file('cube.stl'), file('unrelated.json')], deps);
    expect(open.getState().dialog).toBeNull();
    const s = store.getState();
    expect(s.source).toBe('local');
    expect(s.model!.parts.map((p) => p.id)).toEqual(['box', 'cube']);
    expect(Object.keys(s.model!.assembly!.placements!)).toEqual(['box', 'cube']);
    expect(open.getState().notice!.lines[0]).toMatch(/^unrelated\.json was not used/);
    expect(open.getState().session!.model.id).toBe(s.model!.id);
  });

  it('reconverts with new settings without the files', async () => {
    const { store, deps } = setup();
    await openFiles([file('box.stl')], deps);
    await applyImportSettings({ units: 'inch', up: null, arrange: true }, deps);
    expect(store.getState().model!.bbox.max).toEqual([508, 254, 127]);
  });

  it('refuses a 3MF set and keeps the open model', async () => {
    const { store, open, deps } = setup({ fixture: 'fixture-two-boxes' });
    await openFiles([file('model.3mf'), file('box.stl')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'refuse', message: REFUSE_UNSUPPORTED });
    expect(store.getState().model!.id).toBe('fixture-two-boxes');
    expect(store.callsTo('openLocalModel')).toHaveLength(0);
  });

  it('shows a clear message for a damaged STL', async () => {
    const { open, deps } = setup();
    await openFiles([file('corrupt.stl')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'refuse', message: expect.stringMatching(/corrupt\.stl could not be read/) });
  });
});

describe('CAD sets', () => {
  it('uploads the CAD and assembly files without a question, then navigates and names ignored files', async () => {
    const { api, open, navigate, deps } = setup();
    let resolveUpload!: (v: { id: string }) => void;
    (api.upload as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise((r) => (resolveUpload = r)));
    const done = openFiles([file('part.FCStd'), file('boxes.assembly.json'), file('unrelated.json')], deps);
    await vi.waitFor(() => expect(open.getState().dialog).toMatchObject({ kind: 'progress', title: PROGRESS_UPLOAD }));
    resolveUpload({ id: 'part-1234abcd' });
    await done;
    const sent = (api.upload as ReturnType<typeof vi.fn>).mock.calls[0][0] as File[];
    expect(sent.map((f) => f.name)).toEqual(['part.FCStd', 'boxes.assembly.json']);
    expect(navigate).toHaveBeenCalledWith('#/m/part-1234abcd');
    expect(open.getState().dialog).toBeNull();
    expect(open.getState().notice).toMatchObject({ modelId: 'part-1234abcd', lines: [expect.stringMatching(/^unrelated\.json was not used/)] });
  });

  it('reloads the open model when the upload answers with its id', async () => {
    const { store, navigate, deps } = setup({ fixture: 'fixture-two-boxes', api: { upload: vi.fn(async () => ({ id: 'fixture-two-boxes' })) } });
    await openFiles([file('part.FCStd'), file('two-boxes-alt.assembly.json')], deps);
    expect(store.callsTo('reloadModel')).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('navigates when another model is open', async () => {
    const { store, navigate, deps } = setup({ fixture: 'fixture-two-boxes' });
    await openFiles([file('part.FCStd')], deps);
    expect(store.callsTo('reloadModel')).toHaveLength(0);
    expect(navigate).toHaveBeenCalledWith('#/m/part-1234abcd');
  });

  it('shows a failed export verbatim and does not navigate', async () => {
    const { open, navigate, deps } = setup({ api: { upload: () => Promise.reject(new ApiError(500, 'The document has no solids.')) } });
    await openFiles([file('part.FCStd')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'refuse', title: TITLE_UPLOAD_FAILED, message: 'The document has no solids.' });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('refuses CAD files without a server', async () => {
    const { open, deps } = setup({ canWrite: false });
    await openFiles([file('part.FCStd')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'refuse', message: STATIC_CAD_MESSAGE });
  });
});

describe('assembly files', () => {
  it('applies to a server model through putAssembly, then reloads', async () => {
    const { store, api, open, deps } = setup({ fixture: 'fixture-two-boxes' });
    await openFiles([file('two-boxes-alt.assembly.json')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'confirm-assembly', target: 'server', summary: { steps: 1, referenceParts: 1 } });
    await confirmAssembly(deps);
    expect((api.putAssembly as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('fixture-two-boxes');
    expect(store.callsTo('reloadModel')).toHaveLength(1);
  });

  it('refuses a file with schema errors, listing them', async () => {
    const { open, deps } = setup({ fixture: 'fixture-two-boxes' });
    await openFiles([file('broken.assembly.json')], deps);
    const d = open.getState().dialog;
    expect(d?.kind).toBe('refuse');
    expect(d?.kind === 'refuse' && d.details.length).toBeGreaterThan(0);
  });

  it('applies to a local model in memory and restores the layout for an empty file', async () => {
    const { store, open, deps } = setup();
    await openFiles([file('box.stl'), file('cube.stl'), file('boxes.assembly.json')], deps);
    expect(store.getState().model!.assembly!.placements).toEqual({ cube: { translate: [30, 0, 5] } });
    await openFiles([file('empty.assembly.json')], deps);
    expect(open.getState().dialog).toMatchObject({ kind: 'confirm-assembly', target: 'local' });
    await confirmAssembly(deps);
    const a = store.getState().model!.assembly!;
    expect(a.steps).toBeUndefined();
    expect(Object.keys(a.placements!)).toEqual(['box', 'cube']);
  });
});

describe('saving', () => {
  it('sends the model with assembly null and the assembly separately, then navigates', async () => {
    const { api, navigate, deps } = setup();
    await openFiles([file('box.stl'), file('cube.stl')], deps);
    await saveLocalModel(deps);
    const [model, glb, assembly] = (api.saveMesh as ReturnType<typeof vi.fn>).mock.calls[0] as [Model, ArrayBuffer, Assembly];
    expect(model.assembly).toBeNull();
    expect(glb.byteLength).toBeGreaterThan(0);
    expect(Object.keys(assembly.placements!)).toEqual(['box', 'cube']);
    expect(navigate).toHaveBeenCalledWith(`#/m/${model.id}`);
  });
});

describe('leave guards', () => {
  afterEach(() => clearLeaveGuards());

  const fn = (f: unknown) => f as ReturnType<typeof vi.fn>;
  /** Store actions and API requests made, so a refused leave can be shown to touch neither. */
  const activity = (store: ReturnType<typeof createTestStore>, api: ApiClient) => ({
    store: store.calls.length,
    api: [api.upload, api.saveMesh, api.putAssembly].map((f) => fn(f).mock.calls.length),
  });

  it('a refused mesh drop leaves the open model and asks nothing else', async () => {
    const { store, open, deps } = setup({ fixture: 'fixture-two-boxes' });
    const guard = vi.fn(() => false);
    registerLeaveGuard(guard);
    await openFiles([file('box.stl')], deps);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(store.callsTo('openLocalModel')).toHaveLength(0);
    expect(store.getState().model!.id).toBe('fixture-two-boxes');
    expect(open.getState().dialog).toBeNull();
    expect(open.getState().session).toBeNull();
    clearLeaveGuards();
    registerLeaveGuard(() => true);
    await openFiles([file('box.stl')], deps);
    expect(store.getState().source).toBe('local');
  });

  it('a refused drop is not asked about', async () => {
    const { deps } = setup({ fixture: 'fixture-two-boxes' });
    const guard = vi.fn(() => false);
    registerLeaveGuard(guard);
    await openFiles([file('model.3mf')], deps);
    await openFiles([file('box.stl'), file('part.FCStd')], deps);
    expect(guard).not.toHaveBeenCalled();
  });

  it('a refused CAD upload sends nothing; an allowed one uploads', async () => {
    const { store, api, open, navigate, deps } = setup({ fixture: 'fixture-two-boxes' });
    let allow = false;
    registerLeaveGuard(() => allow);
    const before = activity(store, api);
    await openFiles([file('part.FCStd')], deps);
    expect(activity(store, api)).toEqual(before);
    expect(open.getState().dialog).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    allow = true;
    await openFiles([file('part.FCStd')], deps);
    expect(fn(api.upload)).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('#/m/part-1234abcd');
  });

  it('a refused assembly file changes nothing on a server model or a local one', async () => {
    const server = setup({ fixture: 'fixture-two-boxes' });
    let allow = false;
    registerLeaveGuard(() => allow);
    await openFiles([file('two-boxes-alt.assembly.json')], server.deps);
    const before = activity(server.store, server.api);
    await confirmAssembly(server.deps);
    expect(activity(server.store, server.api)).toEqual(before);
    expect(server.store.getState().model!.assembly!.steps![0].title).toBe('Place the base');

    const local = setup();
    allow = true;
    await openFiles([file('box.stl'), file('cube.stl')], local.deps);
    allow = false;
    await openFiles([file('boxes.assembly.json')], local.deps);
    const localBefore = local.store.callsTo('openLocalModel').length;
    await confirmAssembly(local.deps);
    expect(local.store.callsTo('openLocalModel')).toHaveLength(localBefore);
    expect(local.store.getState().model!.assembly!.steps).toBeUndefined();

    allow = true;
    await openFiles([file('two-boxes-alt.assembly.json')], server.deps);
    await confirmAssembly(server.deps);
    expect(fn(server.api.putAssembly)).toHaveBeenCalledTimes(1);
    expect(server.store.callsTo('reloadModel')).toHaveLength(1);
  });

  it('refused import settings and Save model touch neither the store nor the API', async () => {
    const { store, api, navigate, deps } = setup();
    await openFiles([file('box.stl'), file('cube.stl')], deps);
    let allow = false;
    registerLeaveGuard(() => allow);
    const before = activity(store, api);
    await applyImportSettings({ units: 'inch', up: null, arrange: true }, deps);
    await saveLocalModel(deps);
    expect(activity(store, api)).toEqual(before);
    expect(navigate).not.toHaveBeenCalled();
    allow = true;
    await applyImportSettings({ units: 'inch', up: null, arrange: true }, deps);
    expect(store.getState().model!.parts[0].bbox.max).toEqual([508, 254, 127]);
    await saveLocalModel(deps);
    expect(fn(api.saveMesh)).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(`#/m/${store.getState().model!.id}`);
  });
});
