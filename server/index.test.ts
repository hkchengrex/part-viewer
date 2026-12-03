import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/hash';
import { checkModelSchema } from '../shared/schemas';
import { ResponseRecorder, makeTestDirs, pathLeaks, startTestServer } from './testSupport';

const dirs = makeTestDirs('server-basic');
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
const get = (url: string) => rec.inject(app, { url });

describe('server basics', () => {
  it('GET /api/health', async () => {
    const r = await get('/api/health');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });
  });

  it('GET /api/models is empty on a fresh data folder; fixtures only with ?fixtures=1', async () => {
    expect((await get('/api/models')).json()).toEqual([]);
    expect((await get('/api/models?fixtures=1')).json()).toEqual([
      { id: 'fixture-two-boxes', title: 'fixture two boxes', kind: 'cad', origin: 'fixture', opened_at: null },
      { id: 'fixture-extras', title: 'fixture extras', kind: 'cad', origin: 'fixture', opened_at: null },
    ]);
  });

  it('GET /api/models/:id returns a fixture with its assembly, 404 otherwise', async () => {
    const r = await get('/api/models/fixture-two-boxes');
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const model = r.json();
    expect(checkModelSchema(model)).toEqual([]);
    expect(model.assembly.states[0].id).toBe('open');
    expect(model.assembly.steps.map((s: { title: string }) => s.title)).toEqual(['Place the base', 'Put the lid on']);
    const missing = await get('/api/models/other-12345678');
    expect(missing.statusCode).toBe(404);
    expect(Object.keys(missing.json())).toEqual(['error']);
    expect((await get('/api/models/fixture-extras/status')).json()).toEqual({ state: 'ready' });
    expect((await get('/api/models/other-12345678/status')).statusCode).toBe(404);
  });

  it('GET /data/:id/model.glb serves the fixture GLB and nothing else', async () => {
    const model = (await get('/api/models/fixture-extras')).json();
    const r = await get(`/data/fixture-extras/model.glb?v=${model.fingerprint}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('model/gltf-binary');
    expect(r.headers['cache-control']).toContain('max-age=31536000');
    expect(sha256Hex(new Uint8Array(r.rawPayload))).toBe(model.fingerprint);
    for (const url of ['/data/fixture-extras/model.json', '/data/nope/model.glb', '/data/fixture-extras/', '/api/unknown']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.json(), url).toHaveProperty('error');
    }
    expect((await get('/data/../fixtures/index.json')).body).not.toContain('fixture-two-boxes');
  });

  it('serves the built app with fallback to index.html', async () => {
    const index = await get('/');
    expect(index.statusCode).toBe(200);
    expect(index.body).toContain('Part viewer');
    expect((await get('/assets/app.js')).body).toBe('console.log(1)');
    expect((await get('/some/route')).body).toContain('Part viewer');
  });

  it('the path-leak check recognises drive, UNC and user folder paths', () => {
    expect(pathLeaks(JSON.stringify({ e: 'C:\\Users\\x\\a.FCStd' })).length).toBeGreaterThan(0);
    expect(pathLeaks('{"e":"d:/w/a"}').length).toBeGreaterThan(0);
    expect(pathLeaks(JSON.stringify({ e: '\\\\server\\share\\a' })).length).toBeGreaterThan(0);
    expect(pathLeaks('{"e":"/home/x"}', ['/home/x']).length).toBeGreaterThan(0);
    expect(pathLeaks('{"e":"ready at 12:30, 3 mm"}')).toEqual([]);
  });

  it('answers errors as {"error"} JSON', async () => {
    const r = await rec.inject(app, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: '{not json' });
    expect(r.statusCode).toBe(400);
    expect(Object.keys(r.json())).toEqual(['error']);
  });
});
