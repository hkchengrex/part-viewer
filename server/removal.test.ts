// Removal and the data route (b-server.md tests 9 and 10).

import { existsSync, writeFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildMultipart } from '../web/e2e/support/mockApi';
import { isInside, removeInside } from './paths';
import { ResponseRecorder, makeTestDirs, setFakeExporter, startTestServer, waitFor, writeCad } from './testSupport';

const dirs = makeTestDirs('server-removal');
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
beforeEach(() => setFakeExporter(dirs));

async function uploaded(name: string, data: string): Promise<string> {
  const { contentType, body } = buildMultipart([{ name: 'files', filename: name, data }]);
  const r = await rec.inject(app, { method: 'POST', url: '/api/upload', headers: { 'content-type': contentType }, payload: Buffer.from(body) });
  expect(r.statusCode).toBe(200);
  return r.json().id;
}

async function linked(rel: string): Promise<{ id: string; cad: string }> {
  const cad = writeCad(dirs, rel);
  const id = (await rec.inject(app, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ path: cad }) })).json().id;
  await rec.inject(app, { url: `/api/models/${id}` });
  await waitFor(async () => (await rec.inject(app, { url: `/api/models/${id}/status` })).json().state !== 'exporting');
  expect((await rec.inject(app, { url: `/api/models/${id}` })).statusCode).toBe(200);
  return { id, cad };
}

const del = (url: string) => rec.inject(app, { method: 'DELETE', url });

describe('DELETE /api/models/:id', () => {
  it("deletes an upload's folder, override, job and log", async () => {
    const id = await uploaded('Removable.FCStd', 'removable');
    await rec.inject(app, { method: 'PUT', url: `/api/models/${id}/assembly`, headers: { 'content-type': 'application/json' }, payload: '{"schema_version": 1}' });
    for (const p of [`${dirs.dataDir}/${id}`, `${dirs.overridesDir}/${id}.json`, `${dirs.dataDir}/_jobs/${id}.json`, `${dirs.dataDir}/_logs/${id}.log`]) expect(existsSync(p), p).toBe(true);
    const r = await del(`/api/models/${id}`);
    expect(r.statusCode).toBe(204);
    expect(r.body).toBe('');
    for (const p of [`${dirs.dataDir}/${id}`, `${dirs.overridesDir}/${id}.json`, `${dirs.dataDir}/_jobs/${id}.json`, `${dirs.dataDir}/_logs/${id}.log`]) expect(existsSync(p), p).toBe(false);
    expect((await rec.inject(app, { url: `/api/models/${id}` })).statusCode).toBe(404);
    expect((await rec.inject(app, { url: '/api/models' })).json().some((e: { id: string }) => e.id === id)).toBe(false);
    expect((await del(`/api/models/${id}`)).statusCode).toBe(404);
  });

  it("keeps a linked model's source file and its assembly file", async () => {
    const { id, cad } = await linked('keep/Keep_me.FCStd');
    const asm = cad.replace(/\.FCStd$/, '.assembly.json');
    writeFileSync(asm, '{"schema_version": 1}');
    expect((await del(`/api/models/${id}`)).statusCode).toBe(204);
    expect(existsSync(cad)).toBe(true);
    expect(existsSync(asm)).toBe(true);
    expect(existsSync(`${dirs.dataDir}/${id}`)).toBe(false);
  });

  it('refuses fixtures', async () => {
    const r = await del('/api/models/fixture-two-boxes');
    expect(r.statusCode).toBe(400);
    expect(Object.keys(r.json())).toEqual(['error']);
    expect((await rec.inject(app, { url: '/api/models/fixture-two-boxes' })).statusCode).toBe(200);
  });

  it('a crafted id cannot delete outside the app folders', async () => {
    const sentinel = `${dirs.root}/sentinel.txt`;
    writeFileSync(sentinel, 'keep');
    writeFileSync(`${dirs.dataDir}/sentinel.txt`, 'keep');
    for (const id of ['..', '..%2F..%2Fsentinel.txt', '%2E%2E', '..%5Csentinel.txt', '_jobs', '_tmp', 'registry.json', 'sentinel.txt', 'C%3A%5Cx']) {
      const r = await del(`/api/models/${id}`);
      expect(r.statusCode, id).toBe(404);
    }
    expect(existsSync(sentinel)).toBe(true);
    expect(existsSync(`${dirs.dataDir}/sentinel.txt`)).toBe(true);
    expect(existsSync(`${dirs.dataDir}/registry.json`)).toBe(true);
    expect(existsSync(`${dirs.dataDir}/_jobs`)).toBe(true);
  });

  it('the deletion guard refuses targets outside the given folders', () => {
    expect(isInside(dirs.dataDir, `${dirs.dataDir}/x`)).toBe(true);
    expect(isInside(dirs.dataDir, dirs.dataDir)).toBe(false);
    expect(isInside(dirs.dataDir, `${dirs.dataDir}/../sentinel.txt`)).toBe(false);
    expect(isInside(dirs.dataDir, `${dirs.dataDir}-other/x`)).toBe(false);
    expect(() => removeInside([dirs.dataDir], `${dirs.root}/sentinel.txt`)).toThrow();
    expect(existsSync(`${dirs.root}/sentinel.txt`)).toBe(true);
  });
});

describe('GET /data', () => {
  it('serves model.glb and nothing else under /data', async () => {
    const id = await uploaded('Served.FCStd', 'served');
    const model = (await rec.inject(app, { url: `/api/models/${id}` })).json();
    const glb = await rec.inject(app, { url: `/data/${id}/model.glb?v=${model.fingerprint}` });
    expect(glb.statusCode).toBe(200);
    expect(glb.headers['content-type']).toBe('model/gltf-binary');
    expect(glb.rawPayload.subarray(0, 4).toString('latin1')).toBe('glTF');
    for (const url of [
      `/data/${id}/model.json`,
      `/data/${id}/input.assembly.json`,
      '/data/registry.json',
      `/data/_jobs/${id}.json`,
      `/data/_logs/${id}.log`,
      `/data/_jobs/model.glb`,
      `/data/${id}/../registry.json`,
      `/data/${id}%2F..%2Fregistry.json/model.glb`,
      '/data/',
      `/data/${id}`,
    ]) {
      const r = await rec.inject(app, { url });
      expect(r.statusCode, url).toBe(404);
      expect(r.body, url).not.toContain('opened_at');
      expect(r.body, url).not.toContain('fingerprint');
    }
    expect((await rec.inject(app, { url: `/api/models/${id}` })).headers['cache-control']).toBe('no-store');
  });
});
