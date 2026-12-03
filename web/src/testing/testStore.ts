// An in-memory core store for unit tests: every CoreState field and action of contracts section 10,
// preloaded with a fixture, no network. Actions are recorded in `calls`.

import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand';
import { DEFAULT_VIEW_STATE } from '@shared/types';
import type { Assembly, Model, ViewState } from '@shared/types';
import type { CoreState } from '../contract/store';
import { fixtureModel, isFixtureId } from './fixtures';
import type { FixtureId } from './fixtures';

export interface TestStoreOptions {
  /** The model that is open at the start. Default `fixture-two-boxes`; `null` starts empty. */
  fixture?: FixtureId | null;
  /** A model to start with instead of a fixture. */
  model?: Model;
  /** Opened as a local model (`source: 'local'`). Default false. */
  local?: boolean;
  /** Fields set after the model is open (for example `{ selected: 'Lid' }`). */
  state?: Partial<Pick<CoreState, 'hidden' | 'isolated' | 'hovered' | 'selected' | 'view' | 'assemblyOverride' | 'tool'>>;
  /** Models `openModel(id)` can open besides the fixtures. */
  models?: Record<string, Model>;
}

export interface RecordedCall {
  action: string;
  args: unknown[];
}

export type TestStore = StoreApi<CoreState> & {
  /** Every action called, in order. */
  readonly calls: RecordedCall[];
  /** Calls of one action. */
  callsTo(action: string): unknown[][];
};

function resetFields() {
  return {
    view: { ...DEFAULT_VIEW_STATE } as ViewState,
    hidden: new Set<string>() as ReadonlySet<string>,
    isolated: null,
    hovered: null,
    selected: null,
    assemblyOverride: null as Assembly | null,
    tool: null,
  };
}

function opened(model: Model, source: 'server' | 'local') {
  return {
    ...resetFields(),
    hidden: new Set(model.assembly?.hidden_parts ?? []) as ReadonlySet<string>,
    status: 'ready' as const,
    error: null,
    model,
    source,
  };
}

/** Creates a test store. `openModel` resolves at once: fixtures and `models` open, anything else is an error. */
export function createTestStore(opts: TestStoreOptions = {}): TestStore {
  const calls: RecordedCall[] = [];
  const extra = opts.models ?? {};
  let last: { kind: 'server'; id: string } | { kind: 'local'; model: Model; glb: ArrayBuffer } | null = null;
  const record = (action: string, args: unknown[]) => calls.push({ action, args });

  const initial: Model | null = opts.model ?? (opts.fixture === null ? null : fixtureModel(opts.fixture ?? 'fixture-two-boxes'));
  const source = opts.local ? 'local' : 'server';
  if (initial) last = opts.local ? { kind: 'local', model: initial, glb: new ArrayBuffer(0) } : { kind: 'server', id: initial.id };

  const store = createStore<CoreState>()((set, get) => ({
    status: 'empty',
    error: null,
    model: null,
    source: null,
    ...resetFields(),
    ...(initial ? opened(initial, source) : {}),
    ...opts.state,

    effectiveAssembly() {
      const s = get();
      return s.assemblyOverride ?? s.model?.assembly ?? null;
    },
    async openModel(id) {
      record('openModel', [id]);
      last = { kind: 'server', id };
      const model = extra[id] ? structuredClone(extra[id]) : isFixtureId(id) ? fixtureModel(id) : null;
      if (model) set(opened(model, 'server'));
      else set({ ...resetFields(), status: 'error', error: 'Model not found.', model: null, source: 'server' });
    },
    async openLocalModel(model, glb) {
      record('openLocalModel', [model, glb]);
      last = { kind: 'local', model, glb };
      set(opened(model, 'local'));
    },
    async reloadModel() {
      record('reloadModel', []);
      const req = last;
      if (!req) return;
      if (req.kind === 'server') await get().openModel(req.id);
      else await get().openLocalModel(req.model, req.glb);
    },
    closeModel() {
      record('closeModel', []);
      last = null;
      set({ ...resetFields(), status: 'empty', error: null, model: null, source: null });
    },
    setHidden(partId, hidden) {
      record('setHidden', [partId, hidden]);
      const next = new Set(get().hidden);
      if (hidden) next.add(partId);
      else next.delete(partId);
      set({ hidden: next });
    },
    setIsolated(partId) {
      record('setIsolated', [partId]);
      set({ isolated: partId });
    },
    setHovered(partId) {
      record('setHovered', [partId]);
      set({ hovered: partId });
    },
    setSelected(partId) {
      record('setSelected', [partId]);
      set({ selected: partId });
    },
    setViewState(patch) {
      record('setViewState', [patch]);
      set({ view: { ...get().view, ...patch } });
    },
    setAssemblyOverride(a) {
      record('setAssemblyOverride', [a]);
      set({ assemblyOverride: a });
    },
    setTool(tool) {
      record('setTool', [tool]);
      set(tool === null ? { tool } : { tool, hovered: null });
    },
  }));

  return Object.assign(store, {
    calls,
    callsTo: (action: string) => calls.filter((c) => c.action === action).map((c) => c.args),
  });
}
