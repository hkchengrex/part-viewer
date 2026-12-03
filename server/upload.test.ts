// Uploads and mesh models (b-server.md tests 7 and 8).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/hash';
import { meshModelId } from '../shared/identity';
import { REFUSE_CAD_WITH_MESH, REFUSE_MULTIPLE_ASSEMBLY, REFUSE_MULTIPLE_CAD, REFUSE_NO_USABLE_FILE, REFUSE_UNSUPPORTED } from '../shared/inputSet';
import { isCadName } from '../shared/roles';
import type { Model } from '../shared/types';
import { FIXTURES_DIR } from '../scripts/lib/node';
import { buildMultipart } from '../web/e2e/support/mockApi';
import { ResponseRecorder, exporterRuns, listFiles, makeTestDirs, setFakeExporter, startTestServer } from './testSupport';

const dirs = makeTestDirs('server-upload');
const rec = new ResponseRecorder();
let app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
beforeEach(() => setFakeExporter(dirs));

type Field = { name: string; filename?: string; data: string | Uint8Array };
const post = (url: string, fields: Field[]) => {
  const { contentType, body } = buildMultipart(fields);
  return rec.inject(app, { method: 'POST', url, headers: { 'content-type': contentType }, payload: Buffer.from(body) });
};
const upload = (files: { filename: string; data: string | Uint8Array }[]) => post('/api/upload', files.map((f) => ({ name: 'files', ...f })));
const cadFilesUnder = (dir: string) => listFiles(dir).filter((f) => isCadName(f) || /\/cad-\d+/.test(f));

describe('POST /api/upload', () => {
  it('answers after the export; no CAD file remains under the data folder', async () => {
    setFakeExporter(dirs, { delayMs: 500 });
    const t0 = Date.now();
    const r = await upload([{ filename: 'Snap_fit.FCStd', data: 'snap fit bytes' }]);
    expect(r.statusCode).toBe(200);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(450);
    const id = r.json().id;
    expect(id).toBe(`snap-fit-${sha256Hex(new TextEncoder().encode('snap fit bytes')).slice(0, 8)}`);
    expect(existsSync(`${dirs.dataDir}/${id}/model.json`)).toBe(true);
    expect(cadFilesUnder(dirs.dataDir)).toEqual([]);
    expect(readdirSync(`${dirs.dataDir}/_tmp`)).toEqual([]);
    const m = await rec.inject(app, { url: `/api/models/${id}` });
    expect(m.statusCode).toBe(200);
    expect(m.json().title).toBe('Snap fit');
    const list = (await rec.inject(app, { url: '/api/models' })).json();
    expect(list[0]).toMatchObject({ id, origin: 'upload', kind: 'cad' });
  });

  it('a failed export registers nothing and leaves no CAD file', async () => {
    setFakeExporter(dirs, { fail: 'Cannot read the file.' });
    const r = await upload([{ filename: 'Broken.step', data: 'broken' }]);
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: 'Cannot read the file.' });
    const id = `broken-${sha256Hex(new TextEncoder().encode('broken')).slice(0, 8)}`;
    expect((await rec.inject(app, { url: '/api/models' })).json().some((e: { id: string }) => e.id === id)).toBe(false);
    expect((await rec.inject(app, { url: `/api/models/${id}` })).statusCode).toBe(404);
    expect(existsSync(`${dirs.dataDir}/${id}`)).toBe(false);
    expect(cadFilesUnder(dirs.dataDir)).toEqual([]);
  });

  it('serves the assembly file that came along; a re-upload without one keeps it', async () => {
    const asm = JSON.stringify({ schema_version: 1, reference_parts: ['Base'] });
    const r = await upload([
      { filename: 'Clip.FCStd', data: 'clip bytes' },
      { filename: 'whatever.json', data: asm },
    ]);
    expect(r.statusCode).toBe(200);
    const id = r.json().id;
    expect((await rec.inject(app, { url: `/api/models/${id}` })).json().assembly).toEqual({ schema_version: 1, reference_parts: ['Base'] });
    expect(readFileSync(`${dirs.dataDir}/${id}/input.assembly.json`, 'utf8')).toBe(asm);

    const runs = exporterRuns(dirs);
    const again = await upload([{ filename: 'Clip.FCStd', data: 'clip bytes' }]);
    expect(again.json()).toEqual({ id });
    expect(exporterRuns(dirs)).toBe(runs);
    expect((await rec.inject(app, { url: `/api/models/${id}` })).json().assembly).toEqual({ schema_version: 1, reference_parts: ['Base'] });

    const replaced = await upload([
      { filename: 'Clip.FCStd', data: 'clip bytes' },
      { filename: 'Clip.assembly.json', data: '{"schema_version": 1, "hidden_parts": ["Lid"]}' },
    ]);
    expect(replaced.json()).toEqual({ id });
    expect(exporterRuns(dirs)).toBe(runs);
    expect((await rec.inject(app, { url: `/api/models/${id}` })).json().assembly).toEqual({ schema_version: 1, hidden_parts: ['Lid'] });
  });

  it('refuses invalid sets with the shared messages', async () => {
    const cases: [{ filename: string; data: string }[], number, string][] = [
      [[{ filename: 'a.FCStd', data: 'a' }, { filename: 'b.step', data: 'b' }], 400, REFUSE_MULTIPLE_CAD],
      [[{ filename: 'a.FCStd', data: 'a' }, { filename: 'b.stl', data: 'b' }], 400, REFUSE_CAD_WITH_MESH],
      [[{ filename: 'a.FCStd', data: 'a' }, { filename: 'plate.3mf', data: 'b' }], 400, REFUSE_UNSUPPORTED],
      [[{ filename: 'a.FCStd', data: 'a' }, { filename: 'x.assembly.json', data: '{}' }, { filename: 'y.assembly.json', data: '{}' }], 400, REFUSE_MULTIPLE_ASSEMBLY],
      [[{ filename: 'notes.txt', data: 'a' }], 400, REFUSE_NO_USABLE_FILE],
    ];
    const runs = exporterRuns(dirs);
    for (const [files, status, message] of cases) {
      const r = await upload(files);
      expect(r.statusCode, message).toBe(status);
      expect(r.json()).toEqual({ error: message });
    }
    const mesh = await upload([{ filename: 'a.stl', data: 'solid' }]);
    expect(mesh.statusCode).toBe(400);
    expect(exporterRuns(dirs)).toBe(runs);
    expect(cadFilesUnder(dirs.dataDir)).toEqual([]);
    const notMultipart = await rec.inject(app, { method: 'POST', url: '/api/upload', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(notMultipart.statusCode).toBe(400);
  });

  it('a client file name with ../ writes nothing outside the data folder', async () => {
    const before = listFiles(dirs.root).filter((f) => !f.startsWith(`${dirs.dataDir}/`));
    const r = await upload([{ filename: '../../../escape.FCStd', data: 'escape' }]);
    expect(r.statusCode).toBe(200);
    expect(r.json().id).toBe(`escape-${sha256Hex(new TextEncoder().encode('escape')).slice(0, 8)}`);
    const after = listFiles(dirs.root).filter((f) => !f.startsWith(`${dirs.dataDir}/`));
    expect(after.filter((f) => f !== dirs.countFile)).toEqual(before.filter((f) => f !== dirs.countFile));
    expect(listFiles(dirs.root).some((f) => f.endsWith('escape.FCStd'))).toBe(false);
    const r2 = await upload([{ filename: '..\\..\\evil.json', data: '{"schema_version": 1}' }, { filename: 'C:\\x\\ok.FCStd', data: 'ok' }]);
    expect(r2.statusCode).toBe(200);
    expect(listFiles(dirs.root).some((f) => f.endsWith('evil.json'))).toBe(false);
  });

  it('an oversized request gets 413', async () => {
    const small = await startTestServer(dirs, { maxUploadBytes: 1000 });
    try {
      const { contentType, body } = buildMultipart([{ name: 'files', filename: 'big.FCStd', data: new Uint8Array(5000) }]);
      const r = await rec.inject(small, { method: 'POST', url: '/api/upload', headers: { 'content-type': contentType }, payload: Buffer.from(body) });
      expect(r.statusCode).toBe(413);
      expect(Object.keys(r.json())).toEqual(['error']);
      expect(cadFilesUnder(dirs.dataDir)).toEqual([]);
    } finally {
      await small.close();
    }
  });
});

describe('POST /api/meshes', () => {
  const glb = new Uint8Array(readFileSync(`${FIXTURES_DIR}/fixture-extras/model.glb`));
  const base = JSON.parse(readFileSync(`${FIXTURES_DIR}/fixture-extras/model.json`, 'utf8')) as Model;
  const meshModel = (title: string, bytes: Uint8Array = glb): Model => ({
    ...base,
    id: meshModelId(title, bytes),
    title,
    kind: 'mesh',
    fingerprint: sha256Hex(bytes),
    exporter_version: 0,
    assembly: null,
    warnings: [],
  });
  const send = (model: unknown, bytes: Uint8Array = glb, assembly?: string) =>
    post('/api/meshes', [
      { name: 'model', data: JSON.stringify(model) },
      { name: 'glb', filename: 'model.glb', data: bytes },
      ...(assembly ? [{ name: 'assembly', data: assembly }] : []),
    ]);

  it('stores a mesh model, serves it and keeps it across a restart', async () => {
    const model = meshModel('loose parts +3');
    const asm = JSON.stringify({ schema_version: 1, placements: { Peg: { translate: [1, 2, 3] } } });
    const r = await send(model, glb, asm);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: model.id });
    expect(model.id).toMatch(/^loose-parts-3-[0-9a-f]{8}$/);
    expect((await send(model, glb, asm)).json()).toEqual({ id: model.id });
    const served = (await rec.inject(app, { url: `/api/models/${model.id}` })).json();
    expect(served).toMatchObject({ id: model.id, kind: 'mesh', exporter_version: 0 });
    expect(served.assembly).toEqual({ schema_version: 1, placements: { Peg: { translate: [1, 2, 3] } } });
    const file = await rec.inject(app, { url: `/data/${model.id}/model.glb?v=${model.fingerprint}` });
    expect(sha256Hex(new Uint8Array(file.rawPayload))).toBe(model.fingerprint);

    await app.close();
    app = await startTestServer(dirs);
    const list = (await rec.inject(app, { url: '/api/models' })).json();
    expect(list.find((e: { id: string }) => e.id === model.id)).toMatchObject({ origin: 'mesh', kind: 'mesh', title: 'loose parts +3' });
    expect((await rec.inject(app, { url: `/api/models/${model.id}` })).statusCode).toBe(200);
  });

  it('refuses an invalid GLB, a wrong id, a wrong fingerprint and a non-null assembly', async () => {
    const junk = new TextEncoder().encode('not a glb at all');
    const r1 = await send(meshModel('junk', junk), junk);
    expect(r1.statusCode).toBe(400);
    expect(r1.json().error).toMatch(/^Invalid mesh model: model\.glb/);
    const wrongId = { ...meshModel('a'), id: 'a-00000000' };
    expect((await send(wrongId)).statusCode).toBe(400);
    const traversal = { ...meshModel('a'), id: '../../x' };
    expect((await send(traversal)).statusCode).toBe(400);
    expect((await send({ ...meshModel('b'), fingerprint: '0'.repeat(64) })).statusCode).toBe(400);
    const withAsm = await send({ ...meshModel('c'), assembly: { schema_version: 1 } });
    expect(withAsm.statusCode).toBe(400);
    expect(withAsm.json()).toEqual({ error: 'Invalid mesh model: assembly must be null.' });
    expect((await send({ ...meshModel('d'), kind: 'cad' })).statusCode).toBe(400);
    expect((await post('/api/meshes', [{ name: 'model', data: '{' }, { name: 'glb', filename: 'm.glb', data: glb }])).statusCode).toBe(400);
    expect((await post('/api/meshes', [{ name: 'model', data: JSON.stringify(meshModel('e')) }])).statusCode).toBe(400);
    for (const t of ['junk', 'a', 'b', 'c', 'd']) expect(existsSync(`${dirs.dataDir}/${meshModel(t).id}`)).toBe(false);
  });
});
