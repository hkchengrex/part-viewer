// The core store (contracts section 10): every field and action of CoreState, the loading protocol of
// section 9 through the API client, cancellation of superseded loads, and the resets on open, reload
// and close.

import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand';
import { GlbError, parseGlb } from '@shared/glb';
import type { ParsedGlb } from '@shared/glb';
import { DEFAULT_VIEW_STATE } from '@shared/types';
import type { Assembly, Model, ViewState } from '@shared/types';
import { ApiError, UNREACHABLE_MESSAGE, loadModel } from '../contract/api';
import type { ApiClient } from '../contract/api';
import type { CoreStoreDeps } from '../contract/core';
import type { CoreState } from '../contract/store';
import type { CoreInternalState } from './state';

/** What reloadModel repeats: the route, nothing else of the previous load. */
type LastRequest = { kind: 'server'; id: string } | { kind: 'local'; model: Model; glb: ArrayBuffer } | null;

function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

export function messageOf(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof GlbError) return `The model file could not be read: ${e.message}`;
  if (e instanceof Error && e.message) return e.message;
  return 'The model could not be opened.';
}

function freshView(): ViewState {
  return { ...DEFAULT_VIEW_STATE };
}

type ResetFields = Pick<CoreInternalState, 'view' | 'hidden' | 'isolated' | 'hovered' | 'selected' | 'assemblyOverride' | 'tool'>;

/** Fields reset by open, reload and close (contracts section 10). */
function resetFields(): ResetFields {
  return { view: freshView(), hidden: new Set<string>(), isolated: null, hovered: null, selected: null, assemblyOverride: null, tool: null };
}

function hiddenFrom(assembly: Assembly | null): ReadonlySet<string> {
  return new Set(assembly?.hidden_parts ?? []);
}

/** Checks that every part of the model has geometry in the GLB. */
function checkGeometry(model: Model, geometry: ParsedGlb): void {
  const ids = new Set(geometry.parts.map((p) => p.id));
  const missing = model.parts.filter((p) => !ids.has(p.id)).map((p) => p.id);
  if (missing.length) throw new GlbError(`no geometry for part ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' and others' : ''}.`);
}

async function fetchGlb(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (isAbortError(e) || signal.aborted) throw new DOMException('Aborted', 'AbortError');
    throw new ApiError(0, UNREACHABLE_MESSAGE);
  }
  if (!res.ok) throw new ApiError(res.status, `The model geometry could not be loaded (HTTP ${res.status}).`);
  return res.arrayBuffer();
}

export function createCoreStore({ api }: CoreStoreDeps): StoreApi<CoreState> {
  return createInternalStore(api) as unknown as StoreApi<CoreState>;
}

export function createInternalStore(api: ApiClient): StoreApi<CoreInternalState> {
  // One controller per load. A newer open, a reload or a close aborts it: every await of the older
  // load checks its own signal afterwards, so it can never write into the store again.
  let controller: AbortController | null = null;
  let last: LastRequest = null;

  return createStore<CoreInternalState>()((set, get) => {
    function begin(source: 'server' | 'local'): AbortSignal {
      controller?.abort();
      const own = new AbortController();
      controller = own;
      set({ ...resetFields(), status: 'loading', error: null, model: null, geometry: null, source, loadSeq: get().loadSeq + 1 });
      return own.signal;
    }

    /**
     * Two steps, so that 'ready' always means the parts are in the scene and posed: first the model and
     * geometry arrive while the status is still 'loading', and every subscriber, the viewport included,
     * builds and poses the parts; only then does the status turn 'ready'.
     */
    function finish(signal: AbortSignal, model: Model, geometry: ParsedGlb, source: 'server' | 'local'): void {
      if (signal.aborted) return;
      set({ ...resetFields(), hidden: hiddenFrom(model.assembly), status: 'loading', error: null, model, geometry, source });
      if (signal.aborted) return;
      set({ status: 'ready' });
    }

    function fail(signal: AbortSignal, e: unknown): void {
      if (signal.aborted || isAbortError(e)) return;
      set({ status: 'error', error: messageOf(e), model: null, geometry: null });
    }

    return {
      status: 'empty',
      error: null,
      model: null,
      source: null,
      ...resetFields(),
      geometry: null,
      loadSeq: 0,

      effectiveAssembly() {
        const s = get();
        return s.assemblyOverride ?? s.model?.assembly ?? null;
      },

      async openModel(id) {
        last = { kind: 'server', id };
        const signal = begin('server');
        try {
          const model = await loadModel(api, id, {
            signal,
            onExporting: () => {
              if (!signal.aborted) set({ status: 'exporting' });
            },
          });
          if (signal.aborted) return;
          const bytes = await fetchGlb(api.glbUrl(model.id, model.fingerprint), signal);
          if (signal.aborted) return;
          const geometry = parseGlb(bytes);
          checkGeometry(model, geometry);
          finish(signal, model, geometry, 'server');
        } catch (e) {
          fail(signal, e);
        }
      },

      async openLocalModel(model, glb) {
        last = { kind: 'local', model, glb };
        const signal = begin('local');
        // Let the 'loading' state reach subscribers (and paint) before the synchronous parse.
        await Promise.resolve();
        if (signal.aborted) return;
        try {
          const geometry = parseGlb(glb);
          checkGeometry(model, geometry);
          finish(signal, model, geometry, 'local');
        } catch (e) {
          fail(signal, e);
        }
      },

      async reloadModel() {
        const req = last;
        if (!req) return;
        if (req.kind === 'server') await get().openModel(req.id);
        else await get().openLocalModel(req.model, req.glb);
      },

      closeModel() {
        last = null;
        controller?.abort();
        controller = null;
        set({ ...resetFields(), status: 'empty', error: null, model: null, geometry: null, source: null, loadSeq: get().loadSeq + 1 });
      },

      setHidden(partId, hidden) {
        const current = get().hidden;
        if (current.has(partId) === hidden) return;
        const next = new Set(current);
        if (hidden) next.add(partId);
        else next.delete(partId);
        set({ hidden: next });
      },

      setIsolated(partId) {
        if (get().isolated !== partId) set({ isolated: partId });
      },

      setHovered(partId) {
        if (get().hovered !== partId) set({ hovered: partId });
      },

      setSelected(partId) {
        if (get().selected !== partId) set({ selected: partId });
      },

      setViewState(patch) {
        set({ view: { ...get().view, ...patch } });
      },

      setAssemblyOverride(a) {
        set({ assemblyOverride: a });
      },

      setTool(tool) {
        // A tool owns pointer input: the core's hover ends with it.
        set(tool === null ? { tool } : { tool, hovered: null });
      },
    };
  });
}
