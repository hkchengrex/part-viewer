// The typed data client (contracts sections 9 and 10). One object `api` of type ApiClient, with two
// backends chosen at run time, in this order:
//   1. window.__PV_DATA__ = { mode: 'static', base: '<url>' }   (set by the static bundle's index.html)
//   2. the page URL's query string: ?data=static[&base=<url>]  (default base /fixtures/; used by tests)
//   3. otherwise 'api' mode: the server endpoints of contracts section 9.
// Static mode reads <base>index.json, <base><id>/model.json and <base><id>/model.glb; it cannot
// write, so canWrite is false and the writing members reject with an ApiError.

import type { Assembly, Model, ModelListEntry, ModelStatus } from '@shared/types';

export type { ModelListEntry, ModelStatus } from '@shared/types';

/** Thrown (as a rejection) for every non-2xx answer, with the server's message. */
export class ApiError extends Error {
  /** HTTP status; 0 when the server could not be reached. */
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface ApiClient {
  readonly canWrite: boolean;
  listModels(): Promise<ModelListEntry[]>;
  openPath(path: string): Promise<{ id: string }>;
  /** Resolves when the export has finished. */
  upload(files: File[]): Promise<{ id: string }>;
  saveMesh(model: Model, glb: ArrayBuffer, assembly?: Assembly): Promise<{ id: string }>;
  getModel(id: string): Promise<{ state: 'ready'; model: Model } | { state: 'exporting' }>;
  getStatus(id: string): Promise<ModelStatus>;
  glbUrl(id: string, fingerprint: string): string;
  putAssembly(id: string, assembly: Assembly): Promise<{ assembly: Assembly; warnings: string[] }>;
  deleteAssembly(id: string): Promise<{ assembly: Assembly | null; warnings: string[] }>;
  deleteModel(id: string): Promise<void>;
}

export type DataSource = { mode: 'api' } | { mode: 'static'; base: string };

/** What the static bundle sets before the app's script runs. */
export interface PvDataGlobal {
  mode: 'static';
  base?: string;
}

declare global {
  interface Window {
    __PV_DATA__?: PvDataGlobal;
  }
}

export const DEFAULT_STATIC_BASE = '/fixtures/';
/** The loading protocol's poll interval for GET /api/models/:id/status. */
export const POLL_INTERVAL_MS = 100;
export const READ_ONLY_MESSAGE = 'This viewer is read-only: there is no server to save to.';
export const UNREACHABLE_MESSAGE = 'The viewer server could not be reached. Check that it is running, then try again.';

function withSlash(base: string): string {
  return base.endsWith('/') ? base : `${base}/`;
}

/** The data source for a page, per the order above. Without a window (tests, Node) it is 'api'. */
export function detectDataSource(win?: { __PV_DATA__?: unknown; location?: { search: string } }): DataSource {
  if (!win) return { mode: 'api' };
  const global = win.__PV_DATA__ as Partial<PvDataGlobal> | undefined;
  if (global && typeof global === 'object' && global.mode === 'static') {
    return { mode: 'static', base: withSlash(typeof global.base === 'string' && global.base ? global.base : DEFAULT_STATIC_BASE) };
  }
  const params = new URLSearchParams(win.location?.search ?? '');
  if (params.get('data') === 'static') {
    return { mode: 'static', base: withSlash(params.get('base') || DEFAULT_STATIC_BASE) };
  }
  return { mode: 'api' };
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function errorFrom(res: Response): Promise<ApiError> {
  let message = `Request failed (HTTP ${res.status}).`;
  try {
    const text = await res.text();
    try {
      const body = JSON.parse(text) as { error?: unknown };
      if (body && typeof body.error === 'string' && body.error) message = body.error;
    } catch {
      // Not JSON (for example a static file server's 404 page): keep the generic message.
    }
  } catch {
    // Body unreadable: keep the generic message.
  }
  if (res.status === 404 && message.startsWith('Request failed')) message = 'Not found.';
  return new ApiError(res.status, message);
}

function enc(id: string): string {
  return encodeURIComponent(id);
}

/** Creates a client for an explicit data source (the `api` object uses the detected one). */
export function createApiClient(opts: { source?: DataSource; fetch?: FetchFn } = {}): ApiClient {
  const source = opts.source ?? { mode: 'api' };
  const doFetch: FetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request(url: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, init);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      throw new ApiError(0, UNREACHABLE_MESSAGE);
    }
    if (!res.ok) throw await errorFrom(res);
    return res;
  }
  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    return (await (await request(url, init)).json()) as T;
  }
  const jsonBody = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (source.mode === 'static') {
    const base = withSlash(source.base);
    const readOnly = () => Promise.reject(new ApiError(405, READ_ONLY_MESSAGE));
    const readModel = async (id: string): Promise<Model> => {
      try {
        return await json<Model>(`${base}${enc(id)}/model.json`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) throw new ApiError(404, 'Model not found.');
        throw e;
      }
    };
    return {
      canWrite: false,
      listModels: () => json<ModelListEntry[]>(`${base}index.json`),
      openPath: readOnly,
      upload: readOnly,
      saveMesh: readOnly,
      getModel: async (id) => ({ state: 'ready', model: await readModel(id) }),
      getStatus: async (id) => {
        await readModel(id);
        return { state: 'ready' };
      },
      glbUrl: (id, fingerprint) => `${base}${enc(id)}/model.glb?v=${enc(fingerprint)}`,
      putAssembly: readOnly,
      deleteAssembly: readOnly,
      deleteModel: readOnly,
    };
  }

  return {
    canWrite: true,
    listModels: () => json<ModelListEntry[]>('/api/models'),
    openPath: (path) => json<{ id: string }>('/api/open', jsonBody('POST', { path })),
    upload(files) {
      const form = new FormData();
      for (const f of files) form.append('files', f, f.name);
      return json<{ id: string }>('/api/upload', { method: 'POST', body: form });
    },
    saveMesh(model, glb, assembly) {
      const form = new FormData();
      form.append('model', JSON.stringify(model));
      form.append('glb', new Blob([glb], { type: 'model/gltf-binary' }), 'model.glb');
      if (assembly) form.append('assembly', JSON.stringify(assembly));
      return json<{ id: string }>('/api/meshes', { method: 'POST', body: form });
    },
    async getModel(id) {
      const res = await request(`/api/models/${enc(id)}`);
      if (res.status === 202) return { state: 'exporting' };
      return { state: 'ready', model: (await res.json()) as Model };
    },
    getStatus: (id) => json<ModelStatus>(`/api/models/${enc(id)}/status`),
    glbUrl: (id, fingerprint) => `/data/${enc(id)}/model.glb?v=${enc(fingerprint)}`,
    putAssembly: (id, assembly) =>
      json<{ assembly: Assembly; warnings: string[] }>(`/api/models/${enc(id)}/assembly`, jsonBody('PUT', assembly)),
    deleteAssembly: (id) =>
      json<{ assembly: Assembly | null; warnings: string[] }>(`/api/models/${enc(id)}/assembly`, { method: 'DELETE' }),
    async deleteModel(id) {
      await request(`/api/models/${enc(id)}`, { method: 'DELETE' });
    },
  };
}

/** The client for this page. */
export const api: ApiClient = createApiClient({
  source: detectDataSource(typeof window === 'undefined' ? undefined : window),
});

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The loading protocol of contracts section 9: GET the model; on 202 poll its status every
 * 100 ms until it is 'ready' or 'error', then GET it again. Resolves with the model or rejects with
 * the ApiError of the final GET (for example 500 with the exporter's message).
 * `onExporting` is called once when the first 202 arrives. Aborting `signal` rejects with AbortError.
 */
export async function loadModel(
  client: ApiClient,
  id: string,
  opts: { signal?: AbortSignal; onExporting?: () => void; pollIntervalMs?: number } = {},
): Promise<Model> {
  const interval = opts.pollIntervalMs ?? POLL_INTERVAL_MS;
  let notified = false;
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const res = await client.getModel(id);
    if (res.state === 'ready') return res.model;
    if (!notified) {
      notified = true;
      opts.onExporting?.();
    }
    for (;;) {
      await sleep(interval, opts.signal);
      const status = await client.getStatus(id);
      if (status.state !== 'exporting') break;
    }
  }
}
