// The request-origin guard, the JSON body limit and serving a build made while the server runs.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildMultipart } from '../web/e2e/support/mockApi';
import { JSON_TOO_LARGE, MAX_JSON_BYTES, buildServer } from './index';
import { GUARD_MESSAGES, checkRequest } from './requestGuard';
import { ResponseRecorder, exporterRuns, listFiles, makeTestDirs, setFakeExporter, startTestServer, testConfig, writeCad } from './testSupport';

const dirs = makeTestDirs('server-guard');
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
beforeEach(() => setFakeExporter(dirs));

const port = app.pv.config.port;
const vitePort = app.pv.config.vitePort;
const self = `127.0.0.1:${port}`;
const evil = 'https://evil.example';

type Headers = Record<string, string>;
const multipart = (fields: { name: string; filename?: string; data: string | Uint8Array }[]) => {
  const { contentType, body } = buildMultipart(fields);
  return { contentType, payload: Buffer.from(body) };
};
const uploadReq = (headers: Headers, data = 'guard bytes'): InjectOptions => {
  const { contentType, payload } = multipart([{ name: 'files', filename: 'Guarded.FCStd', data }]);
  return { method: 'POST', url: '/api/upload', headers: { 'content-type': contentType, ...headers }, payload };
};
const meshesReq = (headers: Headers): InjectOptions => {
  const { contentType, payload } = multipart([
    { name: 'model', data: '{}' },
    { name: 'glb', filename: 'model.glb', data: new Uint8Array(64) },
  ]);
  return { method: 'POST', url: '/api/meshes', headers: { 'content-type': contentType, ...headers }, payload };
};
const openReq = (headers: Headers, path: string): InjectOptions => ({
  method: 'POST',
  url: '/api/open',
  headers: { 'content-type': 'application/json', ...headers },
  payload: JSON.stringify({ path }),
});
const putReq = (headers: Headers): InjectOptions => ({
  method: 'PUT',
  url: '/api/models/fixture-extras/assembly',
  headers: { 'content-type': 'application/json', ...headers },
  payload: JSON.stringify({ schema_version: 1, hidden_parts: ['Pad'] }),
});
const deleteAssemblyReq = (headers: Headers): InjectOptions => ({ method: 'DELETE', url: '/api/models/fixture-extras/assembly', headers });
const deleteModelReq = (headers: Headers, id: string): InjectOptions => ({ method: 'DELETE', url: `/api/models/${id}`, headers });

/** Everything the server keeps: data folder (registry, models, temporary uploads) and overrides. */
const snapshot = () => [...listFiles(dirs.dataDir), ...listFiles(dirs.overridesDir)].sort();
const registered = async () => ((await rec.inject(app, { url: '/api/models' })).json() as { id: string }[]).map((e) => e.id);

describe('checkRequest', () => {
  const ports = { server: 5181, vite: 5191 };
  it.each([
    ['no browser signal (curl, npm run open, inject)', 'POST', '/api/open', {}, true],
    ['same origin on 127.0.0.1', 'POST', '/api/upload', { host: '127.0.0.1:5181', origin: 'http://127.0.0.1:5181' }, true],
    ['same origin on localhost', 'DELETE', '/api/models/x', { host: 'localhost:5181', origin: 'http://localhost:5181' }, true],
    ['the Vite dev page through the proxy (Host rewritten, Origin kept)', 'PUT', '/api/models/x/assembly', { host: '127.0.0.1:5181', origin: 'http://localhost:5191', 'sec-fetch-site': 'same-origin' }, true],
    ['a foreign origin', 'POST', '/api/upload', { host: '127.0.0.1:5181', origin: 'https://evil.example' }, false],
    ['an opaque origin (sandboxed page, file URL)', 'POST', '/api/upload', { host: '127.0.0.1:5181', origin: 'null' }, false],
    ['another local port', 'POST', '/api/meshes', { host: '127.0.0.1:5181', origin: 'http://127.0.0.1:3000' }, false],
    ['https on the right port', 'POST', '/api/open', { host: '127.0.0.1:5181', origin: 'https://127.0.0.1:5181' }, false],
    ['cross-site fetch metadata without Origin', 'POST', '/api/open', { host: '127.0.0.1:5181', 'sec-fetch-site': 'cross-site' }, false],
    ['DNS rebinding: own origin, foreign Host', 'POST', '/api/upload', { host: 'evil.example:5181', origin: 'http://evil.example:5181' }, false],
    ['DNS rebinding read of a model', 'GET', '/api/models', { host: 'evil.example:5181', 'sec-fetch-site': 'same-origin' }, false],
    ['DNS rebinding read of a GLB', 'GET', '/data/x/model.glb', { host: 'evil.example:5181', 'sec-fetch-site': 'same-origin' }, false],
    ['a page on the Vite port addressed directly', 'POST', '/api/open', { host: '127.0.0.1:5191', origin: 'http://127.0.0.1:5191' }, false],
    ['a cross-site GET (image, link) is a read', 'GET', '/api/models', { host: '127.0.0.1:5181', 'sec-fetch-site': 'cross-site' }, true],
    ['the app page itself is not guarded', 'GET', '/', { host: 'evil.example:5181', 'sec-fetch-site': 'none' }, true],
  ] as const)('%s', (_name, method, url, headers, ok) => {
    expect(checkRequest({ method, url, headers: { ...headers } }, ports).ok).toBe(ok);
  });
});

describe('cross-site requests are refused before anything happens', () => {
  const foreign: Headers[] = [
    { host: self, origin: evil },
    { host: self, origin: evil, 'sec-fetch-site': 'cross-site' },
    { host: self, 'sec-fetch-site': 'cross-site' },
    { host: `evil.example:${port}`, origin: `http://evil.example:${port}` },
  ];

  it.each(foreign)('upload, meshes, open, PUT and DELETE refused with 403: %o', async (headers) => {
    const cad = writeCad(dirs, 'guard/Linked.FCStd');
    const del = await rec.inject(app, uploadReq({}, 'to keep'));
    expect(del.statusCode).toBe(200);
    const keepId = del.json().id as string;
    const before = snapshot();
    const runs = exporterRuns(dirs);
    const ids = await registered();

    const refused = [
      uploadReq(headers),
      meshesReq(headers),
      openReq(headers, cad),
      putReq(headers),
      deleteAssemblyReq(headers),
      deleteModelReq(headers, keepId),
    ];
    for (const req of refused) {
      const r = await rec.inject(app, req);
      expect(r.statusCode, `${req.method} ${req.url}`).toBe(403);
      expect(Object.keys(r.json())).toEqual(['error']);
      expect([GUARD_MESSAGES.foreignOrigin, GUARD_MESSAGES.foreignHost]).toContain(r.json().error);
    }
    expect(snapshot()).toEqual(before);
    expect(existsSync(`${dirs.dataDir}/_tmp`) ? readdirSync(`${dirs.dataDir}/_tmp`) : []).toEqual([]);
    expect(exporterRuns(dirs)).toBe(runs);
    expect(await registered()).toEqual(ids);
  });

  it('a large cross-site upload is refused without reading it', async () => {
    const before = snapshot();
    const r = await rec.inject(app, uploadReq({ host: self, origin: evil }, 'x'.repeat(2_000_000)));
    expect(r.statusCode).toBe(403);
    expect(snapshot()).toEqual(before);
  });
});

describe('same-origin and header-less requests are accepted', () => {
  const allowed: Headers[] = [
    {},
    { host: self, origin: `http://${self}`, 'sec-fetch-site': 'same-origin' },
    { host: `localhost:${port}`, origin: `http://localhost:${port}` },
    { host: self, origin: `http://127.0.0.1:${vitePort}`, 'sec-fetch-site': 'same-origin' },
  ];

  it.each(allowed)('upload, open, PUT and DELETE succeed: %o', async (headers) => {
    const up = await rec.inject(app, uploadReq(headers, `accepted ${JSON.stringify(headers)}`));
    expect(up.statusCode).toBe(200);
    const id = up.json().id as string;
    expect(await registered()).toContain(id);

    const open = await rec.inject(app, openReq(headers, writeCad(dirs, 'guard/Accepted.FCStd')));
    expect(open.statusCode).toBe(200);

    const put = await rec.inject(app, putReq(headers));
    expect(put.statusCode).toBe(200);
    expect(existsSync(`${dirs.overridesDir}/fixture-extras.json`)).toBe(true);
    const delAsm = await rec.inject(app, deleteAssemblyReq(headers));
    expect(delAsm.statusCode).toBe(200);
    expect(existsSync(`${dirs.overridesDir}/fixture-extras.json`)).toBe(false);

    const del = await rec.inject(app, deleteModelReq(headers, id));
    expect(del.statusCode).toBe(204);
    expect(await registered()).not.toContain(id);
  });

  it('meshes from the own page reaches the route (400 for this invalid model, not 403)', async () => {
    const r = await rec.inject(app, meshesReq({ host: self, origin: `http://${self}` }));
    expect(r.statusCode).toBe(400);
  });

  it('reads from the own page and from the Vite proxy are served', async () => {
    for (const headers of [{ host: self, 'sec-fetch-site': 'same-origin' }, { host: self, origin: `http://localhost:${vitePort}` }]) {
      expect((await rec.inject(app, { url: '/api/models/fixture-two-boxes', headers })).statusCode).toBe(200);
      expect((await rec.inject(app, { url: '/data/fixture-two-boxes/model.glb', headers })).statusCode).toBe(200);
    }
  });
});

describe('JSON body limit', () => {
  const big = (bytes: number) => JSON.stringify({ schema_version: 1, description: 'x'.repeat(bytes) });

  it('an oversized assembly is a 400 that names the assembly limit', async () => {
    const r = await rec.inject(app, { method: 'PUT', url: '/api/models/fixture-extras/assembly', headers: { 'content-type': 'application/json' }, payload: big(MAX_JSON_BYTES + 10) });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: JSON_TOO_LARGE.assembly });
    expect(r.json().error).toContain('10 MB');
    expect(existsSync(`${dirs.overridesDir}/fixture-extras.json`)).toBe(false);
  });

  it('an assembly of a few megabytes is accepted', async () => {
    const r = await rec.inject(app, { method: 'PUT', url: '/api/models/fixture-extras/assembly', headers: { 'content-type': 'application/json' }, payload: big(1_100_000) });
    expect(r.statusCode).toBe(200);
    expect((await rec.inject(app, { method: 'DELETE', url: '/api/models/fixture-extras/assembly' })).statusCode).toBe(200);
  });

  it('an oversized open request is a 400 that names the JSON limit', async () => {
    const r = await rec.inject(app, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ path: 'x'.repeat(MAX_JSON_BYTES) }) });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: JSON_TOO_LARGE.other });
  });
});

describe('the built app', () => {
  it('is served as soon as it exists, without a restart, including a rebuild with new asset names', async () => {
    const webDist = `${dirs.root}/late-dist`;
    const late = await buildServer({ config: testConfig(dirs), webDist });
    try {
      const before = await late.inject({ url: '/' });
      expect(before.statusCode).toBe(503);
      expect(before.body).toContain('not built');
      expect((await late.inject({ url: '/api/models/fixture-two-boxes' })).statusCode).toBe(200);

      mkdirSync(`${webDist}/assets`, { recursive: true });
      writeFileSync(`${webDist}/index.html`, '<!doctype html><title>Part viewer late</title>');
      writeFileSync(`${webDist}/assets/index-aaaa.js`, 'console.log("a")');
      expect((await late.inject({ url: '/' })).body).toContain('Part viewer late');
      expect((await late.inject({ url: '/#/m/x' })).statusCode).toBe(200);
      expect((await late.inject({ url: '/some/route' })).body).toContain('Part viewer late');
      expect((await late.inject({ url: '/assets/index-aaaa.js' })).body).toBe('console.log("a")');

      writeFileSync(`${webDist}/assets/index-bbbb.js`, 'console.log("b")');
      expect((await late.inject({ url: '/assets/index-bbbb.js' })).body).toBe('console.log("b")');
      for (const url of ['/api/unknown', '/data/fixture-two-boxes/model.json', '/data/nope/model.glb']) {
        const r = await late.inject({ url });
        expect(r.statusCode, url).toBe(404);
        expect(r.json(), url).toHaveProperty('error');
      }
    } finally {
      await late.close();
    }
  });
});
