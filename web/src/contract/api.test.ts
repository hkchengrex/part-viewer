import { describe, expect, it, vi } from 'vitest';
import { ApiError, DEFAULT_STATIC_BASE, READ_ONLY_MESSAGE, createApiClient, detectDataSource, loadModel } from './api';
import type { ApiClient } from './api';
import type { Model } from '@shared/types';

const model = { id: 'm-12345678', title: 'm', parts: [] } as unknown as Model;

function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A fetch stub that answers from a table of `METHOD url` keys and records calls. */
function stubFetch(table: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = table[key];
    if (!handler) throw new Error(`unexpected request ${key}`);
    return handler();
  });
  return { fetch, calls };
}

describe('data source selection', () => {
  it('window.__PV_DATA__ comes first', () => {
    expect(detectDataSource({ __PV_DATA__: { mode: 'static', base: './data/' }, location: { search: '?data=api' } })).toEqual({
      mode: 'static',
      base: './data/',
    });
    expect(detectDataSource({ __PV_DATA__: { mode: 'static', base: './data' } })).toEqual({ mode: 'static', base: './data/' });
  });

  it('then the query string, with base defaulting to /fixtures/', () => {
    expect(detectDataSource({ location: { search: '?data=static' } })).toEqual({ mode: 'static', base: DEFAULT_STATIC_BASE });
    expect(DEFAULT_STATIC_BASE).toBe('/fixtures/');
    expect(detectDataSource({ location: { search: '?testFeature=1&data=static&base=/b/' } })).toEqual({ mode: 'static', base: '/b/' });
  });

  it('otherwise api mode', () => {
    expect(detectDataSource({ location: { search: '' } })).toEqual({ mode: 'api' });
    expect(detectDataSource({ location: { search: '?data=other' } })).toEqual({ mode: 'api' });
    expect(detectDataSource({ __PV_DATA__: { mode: 'other' }, location: { search: '' } })).toEqual({ mode: 'api' });
    expect(detectDataSource(undefined)).toEqual({ mode: 'api' });
  });
});

describe('api mode', () => {
  it('a 202 from GET /api/models/:id becomes {state: "exporting"}; 200 carries the model', async () => {
    const { fetch } = stubFetch({
      'GET /api/models/a-1': () => json(202, { state: 'exporting' }),
      'GET /api/models/b-2': () => json(200, model),
    });
    const client = createApiClient({ fetch });
    expect(client.canWrite).toBe(true);
    expect(await client.getModel('a-1')).toEqual({ state: 'exporting' });
    expect(await client.getModel('b-2')).toEqual({ state: 'ready', model });
  });

  it('every non-2xx answer becomes an ApiError with the server message', async () => {
    const { fetch } = stubFetch({
      'GET /api/models/x': () => json(404, { error: 'Model not found.' }),
      'GET /api/models/y': () => json(500, { error: 'Export failed: no shape.' }),
      'POST /api/open': () => json(400, { error: 'The path must be absolute.' }),
      'POST /api/upload': () => json(413, { error: 'Too large.' }),
      'PUT /api/models/x/assembly': () => json(400, { error: 'steps: must be an array' }),
      'DELETE /api/models/f': () => json(400, { error: 'Fixtures cannot be removed.' }),
      'GET /api/models/z/status': () => new Response('<html>oops</html>', { status: 502 }),
    });
    const client = createApiClient({ fetch });
    const cases: [Promise<unknown>, number, string][] = [
      [client.getModel('x'), 404, 'Model not found.'],
      [client.getModel('y'), 500, 'Export failed: no shape.'],
      [client.openPath('rel'), 400, 'The path must be absolute.'],
      [client.upload([]), 413, 'Too large.'],
      [client.putAssembly('x', { schema_version: 1 }), 400, 'steps: must be an array'],
      [client.deleteModel('f'), 400, 'Fixtures cannot be removed.'],
      [client.getStatus('z'), 502, 'Request failed (HTTP 502).'],
    ];
    for (const [p, status, message] of cases) {
      const err = await p.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ status, message });
    }
  });

  it('a network failure becomes ApiError with status 0', async () => {
    const client = createApiClient({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(client.listModels()).rejects.toMatchObject({ status: 0 });
  });

  it('sends each request in the shape of contracts section 9', async () => {
    const { fetch, calls } = stubFetch({
      'GET /api/models': () => json(200, []),
      'POST /api/open': () => json(200, { id: 'a-1' }),
      'POST /api/upload': () => json(200, { id: 'u-1' }),
      'POST /api/meshes': () => json(200, { id: 'm-1' }),
      'GET /api/models/a%2Fb/status': () => json(200, { state: 'ready' }),
      'PUT /api/models/a-1/assembly': () => json(200, { assembly: { schema_version: 1 }, warnings: [] }),
      'DELETE /api/models/a-1/assembly': () => json(200, { assembly: null, warnings: [] }),
      'DELETE /api/models/a-1': () => new Response(null, { status: 204 }),
    });
    const client = createApiClient({ fetch });
    expect(await client.listModels()).toEqual([]);
    expect(await client.openPath('C:/x/y.FCStd')).toEqual({ id: 'a-1' });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ path: 'C:/x/y.FCStd' });

    const file = new File([new Uint8Array([1, 2, 3])], 'box.FCStd');
    expect(await client.upload([file])).toEqual({ id: 'u-1' });
    const uploadBody = calls[2].init?.body as FormData;
    expect(uploadBody.getAll('files').map((f) => (f as File).name)).toEqual(['box.FCStd']);

    expect(await client.saveMesh(model, new Uint8Array([9]).buffer, { schema_version: 1 })).toEqual({ id: 'm-1' });
    const meshBody = calls[3].init?.body as FormData;
    expect(JSON.parse(meshBody.get('model') as string)).toEqual(model);
    expect((meshBody.get('glb') as File).size).toBe(1);
    expect(JSON.parse(meshBody.get('assembly') as string)).toEqual({ schema_version: 1 });

    expect(await client.getStatus('a/b')).toEqual({ state: 'ready' });
    expect(await client.putAssembly('a-1', { schema_version: 1 })).toEqual({ assembly: { schema_version: 1 }, warnings: [] });
    expect(calls[5].init?.method).toBe('PUT');
    expect(await client.deleteAssembly('a-1')).toEqual({ assembly: null, warnings: [] });
    expect(await client.deleteModel('a-1')).toBeUndefined();
    expect(client.glbUrl('a-1', 'abc')).toBe('/data/a-1/model.glb?v=abc');
  });
});

describe('static mode', () => {
  it('reads index.json, model.json and model.glb under the base', async () => {
    const { fetch } = stubFetch({
      'GET ./data/index.json': () => json(200, [{ id: 'm-12345678' }]),
      'GET ./data/m-12345678/model.json': () => json(200, model),
      'GET ./data/nope/model.json': () => new Response('Not found', { status: 404 }),
    });
    const client = createApiClient({ source: { mode: 'static', base: './data' }, fetch });
    expect(client.canWrite).toBe(false);
    expect(await client.listModels()).toEqual([{ id: 'm-12345678' }]);
    expect(await client.getModel('m-12345678')).toEqual({ state: 'ready', model });
    expect(await client.getStatus('m-12345678')).toEqual({ state: 'ready' });
    await expect(client.getModel('nope')).rejects.toMatchObject({ status: 404, message: 'Model not found.' });
    expect(client.glbUrl('m-12345678', 'f00')).toBe('./data/m-12345678/model.glb?v=f00');
  });

  it('the writing members throw (reject with ApiError) and send nothing', async () => {
    const { fetch } = stubFetch({});
    const client = createApiClient({ source: { mode: 'static', base: '/fixtures/' }, fetch });
    const writers = [
      client.openPath('C:/x.FCStd'),
      client.upload([]),
      client.saveMesh(model, new ArrayBuffer(1)),
      client.putAssembly('x', { schema_version: 1 }),
      client.deleteAssembly('x'),
      client.deleteModel('x'),
    ];
    for (const p of writers) {
      const err = await p.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).message).toBe(READ_ONLY_MESSAGE);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('loadModel (loading protocol)', () => {
  function scripted(answers: ('exporting' | 'ready' | 'error' | 'fail')[], statuses: ('exporting' | 'ready' | 'error')[]): ApiClient {
    const client = createApiClient({ fetch: async () => json(200, {}) });
    return {
      ...client,
      getModel: vi.fn(async () => {
        const a = answers.shift();
        if (a === 'exporting') return { state: 'exporting' as const };
        if (a === 'fail') throw new ApiError(500, 'Export failed badly.');
        return { state: 'ready' as const, model };
      }),
      getStatus: vi.fn(async () => ({ state: statuses.shift() ?? 'ready' })),
    };
  }

  it('polls status after a 202 until ready, then fetches the model again', async () => {
    const client = scripted(['exporting', 'ready'], ['exporting', 'exporting', 'ready']);
    const onExporting = vi.fn();
    expect(await loadModel(client, 'a', { pollIntervalMs: 1, onExporting })).toBe(model);
    expect(client.getStatus).toHaveBeenCalledTimes(3);
    expect(client.getModel).toHaveBeenCalledTimes(2);
    expect(onExporting).toHaveBeenCalledTimes(1);
  });

  it('after an error status, the final GET decides (500 rejects with the message)', async () => {
    const client = scripted(['exporting', 'fail'], ['error']);
    await expect(loadModel(client, 'a', { pollIntervalMs: 1 })).rejects.toMatchObject({ status: 500, message: 'Export failed badly.' });
  });

  it('aborts with AbortError', async () => {
    const client = scripted(['exporting'], ['exporting', 'exporting', 'exporting']);
    const ctrl = new AbortController();
    const p = loadModel(client, 'a', { pollIntervalMs: 50, signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
