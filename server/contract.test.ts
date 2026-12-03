// Contract shape (b-server.md test 11): every endpoint and status of contracts section 9, read
// through the kit's typed API client, so the responses must match the types it expects.

import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/hash';
import { meshModelId } from '../shared/identity';
import { checkAssemblySchema, checkModelSchema } from '../shared/schemas';
import type { Assembly, Model, ModelListEntry, ModelStatus } from '../shared/types';
import { FIXTURES_DIR } from '../scripts/lib/node';
import { ApiError, createApiClient, loadModel } from '../web/src/contract/api';
import { ResponseRecorder, makeTestDirs, setFakeExporter, startTestServer, writeCad } from './testSupport';

const dirs = makeTestDirs('server-contract');
setFakeExporter(dirs, { delayMs: 300 });
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
const client = createApiClient({ source: { mode: 'api' }, fetch: rec.fetchFor(app) });
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});

function isListEntry(v: unknown): v is ModelListEntry {
  const e = v as ModelListEntry;
  return (
    typeof e === 'object' && e !== null && Object.keys(e).sort().join() === 'id,kind,opened_at,origin,title' &&
    typeof e.id === 'string' && typeof e.title === 'string' && (e.kind === 'cad' || e.kind === 'mesh') &&
    ['link', 'upload', 'mesh', 'fixture'].includes(e.origin) &&
    (e.opened_at === null ? e.origin === 'fixture' : typeof e.opened_at === 'string' && !Number.isNaN(Date.parse(e.opened_at)))
  );
}

function isStatus(v: unknown): v is ModelStatus {
  const s = v as ModelStatus;
  return ['ready', 'exporting', 'error'].includes(s.state) && (s.message === undefined || typeof s.message === 'string') && Object.keys(s).every((k) => k === 'state' || k === 'message');
}

function isServedModel(v: unknown): v is Model {
  const m = v as Model;
  return checkModelSchema(m).length === 0 && (m.assembly === null || checkAssemblySchema(m.assembly).length === 0);
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error('expected an ApiError');
}

function file(name: string, data: string | Uint8Array): File {
  return new File([typeof data === 'string' ? data : new Uint8Array(data)], name);
}

describe('contract shape through the typed client', () => {
  it('GET /api/health', async () => {
    const r = await rec.inject(app, { url: '/api/health' });
    expect(r.json()).toEqual({ ok: true });
  });

  it('POST /api/open: 200 {id} and 400', async () => {
    const res = await client.openPath(writeCad(dirs, 'c/Contract_box.FCStd'));
    expect(Object.keys(res)).toEqual(['id']);
    expect(res.id).toMatch(/^contract-box-[0-9a-f]{8}$/);
    const e = await apiError(client.openPath('relative/path.FCStd'));
    expect(e.status).toBe(400);
    expect(e.message.length).toBeGreaterThan(0);
  });

  it('GET /api/models, with and without fixtures', async () => {
    const list = await client.listModels();
    expect(list.length).toBeGreaterThan(0);
    expect(list.every(isListEntry)).toBe(true);
    const r = await rec.inject(app, { url: '/api/models?fixtures=1' });
    expect((r.json() as unknown[]).every(isListEntry)).toBe(true);
  });

  it('GET /api/models/:id 202 and 200 and /status, through the loading protocol', async () => {
    const { id } = await client.openPath(writeCad(dirs, 'c/Protocol.FCStd'));
    const first = await client.getModel(id);
    expect(first).toEqual({ state: 'exporting' });
    const status = await client.getStatus(id);
    expect(isStatus(status)).toBe(true);
    expect(status.state).toBe('exporting');
    let exporting = 0;
    const model = await loadModel(client, id, { pollIntervalMs: 50, onExporting: () => exporting++ });
    expect(isServedModel(model)).toBe(true);
    expect(model.id).toBe(id);
    expect(isStatus(await client.getStatus(id))).toBe(true);
    const ready = await client.getModel(id);
    expect(ready.state).toBe('ready');
  });

  it('GET /api/models/:id 404 and 500; /status 404', async () => {
    expect((await apiError(client.getModel('nope-00000000'))).status).toBe(404);
    expect((await apiError(client.getStatus('nope-00000000'))).status).toBe(404);
    setFakeExporter(dirs, { fail: 'Contract failure.' });
    const { id } = await client.openPath(writeCad(dirs, 'c/Failing.FCStd'));
    const e = await apiError(loadModel(client, id, { pollIntervalMs: 50 }));
    expect(e.status).toBe(500);
    expect(e.message).toBe('Contract failure.');
    const s = await client.getStatus(id);
    expect(isStatus(s) && s.state === 'error' && s.message === 'Contract failure.').toBe(true);
    setFakeExporter(dirs, { delayMs: 300 });
  });

  it('POST /api/upload: 200, 400, 413 and 500', async () => {
    const ok = await client.upload([file('Up_contract.FCStd', 'up contract')]);
    expect(Object.keys(ok)).toEqual(['id']);
    const model = await loadModel(client, ok.id);
    expect(isServedModel(model)).toBe(true);
    expect((await apiError(client.upload([file('a.FCStd', 'a'), file('b.FCStd', 'b')]))).status).toBe(400);
    setFakeExporter(dirs, { fail: 'Upload export failed.' });
    const e500 = await apiError(client.upload([file('Fails.FCStd', 'fails')]));
    expect(e500.status).toBe(500);
    expect(e500.message).toBe('Upload export failed.');
    setFakeExporter(dirs, { delayMs: 300 });
    const small = await startTestServer(dirs, { maxUploadBytes: 100 });
    try {
      const smallClient = createApiClient({ source: { mode: 'api' }, fetch: rec.fetchFor(small) });
      const e413 = await apiError(smallClient.upload([file('Huge.FCStd', new Uint8Array(1000))]));
      expect(e413.status).toBe(413);
    } finally {
      await small.close();
    }
  });

  it('POST /api/meshes: 200 and 400', async () => {
    const glb = new Uint8Array(readFileSync(`${FIXTURES_DIR}/fixture-two-boxes/model.glb`));
    const base = JSON.parse(readFileSync(`${FIXTURES_DIR}/fixture-two-boxes/model.json`, 'utf8')) as Model;
    const model: Model = { ...base, id: meshModelId('mesh contract', glb), title: 'mesh contract', kind: 'mesh', fingerprint: sha256Hex(glb), exporter_version: 0, assembly: null, warnings: [] };
    const assembly: Assembly = { schema_version: 1, hidden_parts: ['Lid'] };
    const res = await client.saveMesh(model, glb.slice().buffer, assembly);
    expect(res).toEqual({ id: model.id });
    const served = await loadModel(client, model.id);
    expect(isServedModel(served)).toBe(true);
    expect(served.assembly).toEqual(assembly);
    expect((await apiError(client.saveMesh({ ...model, id: 'mesh-contract-00000000' }, glb.slice().buffer))).status).toBe(400);
  });

  it('GET /data/:id/model.glb: 200 and 404', async () => {
    const r = await rec.inject(app, { url: client.glbUrl('fixture-two-boxes', 'x') });
    expect(r.statusCode).toBe(200);
    expect((await rec.inject(app, { url: client.glbUrl('nope-00000000', 'x') })).statusCode).toBe(404);
  });

  it('PUT and DELETE /api/models/:id/assembly: 200, 400 and 404', async () => {
    const put = await client.putAssembly('fixture-extras', { schema_version: 1, reference_parts: ['Pad', 'Nope'] });
    expect(Object.keys(put).sort()).toEqual(['assembly', 'warnings']);
    expect(checkAssemblySchema(put.assembly)).toEqual([]);
    expect(put.warnings).toEqual(['Unknown part "Nope" in reference_parts; ignored.']);
    expect(put.warnings.every((w) => !w.startsWith('assembly: '))).toBe(true);
    const served = await loadModel(client, 'fixture-extras');
    expect(served.warnings).toEqual(['assembly: Unknown part "Nope" in reference_parts; ignored.']);
    expect((await apiError(client.putAssembly('fixture-extras', { schema_version: 3 } as unknown as Assembly))).status).toBe(400);
    expect((await apiError(client.putAssembly('nope-00000000', { schema_version: 1 }))).status).toBe(404);
    const del = await client.deleteAssembly('fixture-extras');
    expect(Object.keys(del).sort()).toEqual(['assembly', 'warnings']);
    expect(del.assembly === null || checkAssemblySchema(del.assembly).length === 0).toBe(true);
    expect((await apiError(client.deleteAssembly('nope-00000000'))).status).toBe(404);
  });

  it('DELETE /api/models/:id: 204, 400 and 404', async () => {
    const { id } = await client.upload([file('To_delete.FCStd', 'to delete')]);
    await expect(client.deleteModel(id)).resolves.toBeUndefined();
    expect((await apiError(client.deleteModel('fixture-two-boxes'))).status).toBe(400);
    expect((await apiError(client.deleteModel(id))).status).toBe(404);
  });

  it('every error body is exactly {"error": string}', () => {
    const errors = rec.responses.filter((r) => r.status >= 400);
    expect(errors.length).toBeGreaterThan(5);
    for (const r of errors) {
      const body = JSON.parse(r.body) as Record<string, unknown>;
      expect(Object.keys(body), r.url).toEqual(['error']);
      expect(typeof body.error).toBe('string');
    }
  });
});
