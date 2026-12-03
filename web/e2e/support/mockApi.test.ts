import { describe, expect, it } from 'vitest';
import { writeGlb } from '../../../shared/glb';
import { sha256Hex } from '../../../shared/hash';
import { linkedModelId, meshModelId, uploadModelId } from '../../../shared/identity';
import {
  REFUSE_ASSEMBLY_WITHOUT_MODEL,
  REFUSE_CAD_WITH_MESH,
  REFUSE_MULTIPLE_CAD,
  REFUSE_UNSUPPORTED,
} from '../../../shared/inputSet';
import { checkModelSchema } from '../../../shared/schemas';
import type { Model, ModelListEntry } from '../../../shared/types';
import { utf8Decode, utf8Encode } from '../../../shared/utf8';
import { MOCK_MESSAGES, MockApi, OLDER_EXPORTER_WARNING, buildMultipart, exportFailedWarning, parseMultipart, sourceMissingMessage } from './mockApi';
import type { MockResponse } from './mockApi';

function body(res: MockResponse): any {
  return res.body ? JSON.parse(utf8Decode(res.body)) : null;
}

async function call(mock: MockApi, method: string, url: string, json?: unknown) {
  const res = await mock.handle({
    method,
    url,
    headers: json === undefined ? {} : { 'Content-Type': 'application/json' },
    body: json === undefined ? null : utf8Encode(JSON.stringify(json)),
  });
  return { status: res.status, body: body(res), raw: res };
}

async function upload(mock: MockApi, files: { name: string; data: string | Uint8Array }[], headers: Record<string, string> = {}) {
  const mp = buildMultipart(files.map((f) => ({ name: 'files', filename: f.name, data: f.data })));
  const res = await mock.handle({ method: 'POST', url: '/api/upload', headers: { 'content-type': mp.contentType, ...headers }, body: mp.body });
  return { status: res.status, body: body(res) };
}

describe('MockApi: registry, fixtures, data route', () => {
  it('health, empty registry, fixtures appended with ?fixtures=1', async () => {
    const mock = new MockApi();
    expect(await call(mock, 'GET', '/api/health')).toMatchObject({ status: 200, body: { ok: true } });
    expect((await call(mock, 'GET', '/api/models')).body).toEqual([]);
    const withFixtures = (await call(mock, 'GET', 'http://127.0.0.1:5173/api/models?fixtures=1')).body as ModelListEntry[];
    expect(withFixtures).toEqual([
      { id: 'fixture-two-boxes', title: 'fixture two boxes', kind: 'cad', origin: 'fixture', opened_at: null },
      { id: 'fixture-extras', title: 'fixture extras', kind: 'cad', origin: 'fixture', opened_at: null },
    ]);
  });

  it('serves fixtures by id with the embedded assembly, status ready, GLB; refuses to delete them', async () => {
    const mock = new MockApi();
    const r = await call(mock, 'GET', '/api/models/fixture-extras');
    expect(r.status).toBe(200);
    expect(checkModelSchema(r.body)).toEqual([]);
    expect(r.body.assembly.hidden_parts).toEqual(['Coupon']);
    expect((await call(mock, 'GET', '/api/models/fixture-extras/status')).body).toEqual({ state: 'ready' });
    const glb = await mock.handle({ method: 'GET', url: '/data/fixture-two-boxes/model.glb?v=abc' });
    expect(glb.status).toBe(200);
    expect(glb.headers['content-type']).toBe('model/gltf-binary');
    expect(sha256Hex(glb.body!)).toBe((await call(mock, 'GET', '/api/models/fixture-two-boxes')).body.fingerprint);
    expect(await call(mock, 'DELETE', '/api/models/fixture-two-boxes')).toMatchObject({ status: 400, body: { error: MOCK_MESSAGES.fixtureDelete } });
  });

  it('404 for unknown ids and routes; only model.glb under /data', async () => {
    const mock = new MockApi();
    for (const [m, u] of [
      ['GET', '/api/models/nope-12345678'],
      ['GET', '/api/models/nope-12345678/status'],
      ['DELETE', '/api/models/nope-12345678'],
      ['DELETE', '/api/models/nope-12345678/assembly'],
      ['GET', '/api/nothing'],
      ['GET', '/data/fixture-two-boxes/model.json'],
      ['GET', '/data/nope/model.glb'],
    ]) {
      const r = await call(mock, m, u);
      expect(r.status, `${m} ${u}`).toBe(404);
      expect(typeof r.body.error).toBe('string');
    }
    expect((await call(mock, 'PUT', '/api/models/nope/assembly', { schema_version: 1 })).status).toBe(404);
  });

  it('lists newest first and updates opened_at on GET', async () => {
    const mock = new MockApi({ models: [{ title: 'old one', openedAt: '2026-01-01T00:00:00.000Z' }, { title: 'new one', openedAt: '2026-02-01T00:00:00.000Z' }] });
    let list = (await call(mock, 'GET', '/api/models')).body as ModelListEntry[];
    expect(list.map((e) => e.title)).toEqual(['new one', 'old one']);
    await call(mock, 'GET', `/api/models/${list[1].id}`);
    list = (await call(mock, 'GET', '/api/models')).body as ModelListEntry[];
    expect(list.map((e) => e.title)).toEqual(['old one', 'new one']);
    expect(list[0]).toMatchObject({ kind: 'cad', origin: 'link' });
  });

  it('records requests', async () => {
    const mock = new MockApi();
    await call(mock, 'POST', '/api/open', { path: 'relative.FCStd' });
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({ method: 'POST', path: '/api/open', status: 400, json: { path: 'relative.FCStd' } });
    expect(mock.requestsTo('POST', '/api/open')).toHaveLength(1);
  });
});

describe('MockApi: open by path and the loading protocol', () => {
  it('opens a CAD path: id per the identity rule, same path in other case gives the same entry; no export yet', async () => {
    const mock = new MockApi();
    const r = await call(mock, 'POST', '/api/open', { path: 'C:/Work/Desk_Vise.FCStd' });
    expect(r).toMatchObject({ status: 200, body: { id: linkedModelId('C:/Work/Desk_Vise.FCStd').id } });
    expect(r.body.id).toMatch(/^desk-vise-[0-9a-f]{8}$/);
    expect((await call(mock, 'POST', '/api/open', { path: 'c:\\work\\desk_vise.fcstd' })).body.id).toBe(r.body.id);
    expect((await call(mock, 'GET', '/api/models')).body).toHaveLength(1);
    expect(mock.exportRuns(r.body.id)).toBe(0);
  });

  it('refuses relative paths and resolves folders with exactly one CAD file', async () => {
    const mock = new MockApi({ folders: { 'C:/p/one': ['a.FCStd', 'a.assembly.json'], 'C:/p/two': ['a.FCStd', 'b.step'], 'C:/p/none': ['x.stl'] } });
    expect((await call(mock, 'POST', '/api/open', { path: 'x.FCStd' })).status).toBe(400);
    expect((await call(mock, 'POST', '/api/open', { path: 'C:/p/one' })).body.id).toBe(linkedModelId('C:/p/one/a.FCStd').id);
    const two = await call(mock, 'POST', '/api/open', { path: 'C:/p/two' });
    expect(two.status).toBe(400);
    expect(two.body.error).toContain('a.FCStd, b.step');
    expect(two.body.error).not.toContain('C:/');
    expect((await call(mock, 'POST', '/api/open', { path: 'C:/p/none' })).status).toBe(400);
    expect((await call(mock, 'POST', '/api/open', { path: 'C:/p/unknown' })).status).toBe(400);
  });

  it('a stale model answers 202, then status exporting for the scripted polls, then ready, then 200', async () => {
    const mock = new MockApi({ defaultExportPolls: 2 });
    const { id } = (await call(mock, 'POST', '/api/open', { path: 'C:/w/box.FCStd' })).body;
    expect(await call(mock, 'GET', `/api/models/${id}`)).toMatchObject({ status: 202, body: { state: 'exporting' } });
    // Concurrent requests share one export.
    expect((await call(mock, 'GET', `/api/models/${id}`)).status).toBe(202);
    expect((await call(mock, 'GET', `/data/${id}/model.glb`)).status).toBe(404);
    expect((await call(mock, 'GET', `/api/models/${id}/status`)).body).toEqual({ state: 'exporting' });
    expect((await call(mock, 'GET', `/api/models/${id}/status`)).body).toEqual({ state: 'exporting' });
    expect((await call(mock, 'GET', `/api/models/${id}/status`)).body).toEqual({ state: 'ready' });
    const r = await call(mock, 'GET', `/api/models/${id}`);
    expect(r.status).toBe(200);
    expect(checkModelSchema(r.body)).toEqual([]);
    expect(r.body).toMatchObject({ id, title: 'box', assembly: null, warnings: [] });
    expect(mock.exportRuns(id)).toBe(1);
    expect((await mock.handle({ method: 'GET', url: `/data/${id}/model.glb` })).status).toBe(200);
  });

  it('a failed export without an earlier one: status error, GET 500, not retried until the source changes', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'broken', export: { polls: 1, error: 'No shape with faces.' } });
    expect((await call(mock, 'GET', `/api/models/${id}`)).status).toBe(202);
    expect((await call(mock, 'GET', `/api/models/${id}/status`)).body).toEqual({ state: 'exporting' });
    expect((await call(mock, 'GET', `/api/models/${id}/status`)).body).toEqual({ state: 'error', message: 'No shape with faces.' });
    expect(await call(mock, 'GET', `/api/models/${id}`)).toMatchObject({ status: 500, body: { error: 'No shape with faces.' } });
    expect((await call(mock, 'GET', `/api/models/${id}`)).status).toBe(500);
    expect(mock.exportRuns(id)).toBe(1);
    mock.touchSource(id, { polls: 0 });
    expect((await call(mock, 'GET', `/api/models/${id}`)).status).toBe(200);
    expect(mock.exportRuns(id)).toBe(2);
  });

  it('a failed export with an earlier one: 200 with the earlier model and the warning', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'flaky', export: { polls: 0, error: 'Boom' }, hasEarlierExport: true });
    const r = await call(mock, 'GET', `/api/models/${id}`);
    expect(r.status).toBe(200);
    expect(r.body.warnings).toEqual([exportFailedWarning('Boom')]);
    expect(r.body.warnings[0]).toBe('Export failed: Boom. Showing the last good export.');
    // Like the server: a message that already ends with a period does not get a second one.
    expect(exportFailedWarning('Broken shape.')).toBe('Export failed: Broken shape. Showing the last good export.');
  });

  it('like the server: opening a known path again updates opened_at; PUT assembly before the first export is 400', async () => {
    const mock = new MockApi(); // its clock is strictly increasing
    const { id } = (await call(mock, 'POST', '/api/open', { path: 'C:/w/box.FCStd' })).body;
    const first = ((await call(mock, 'GET', '/api/models')).body as ModelListEntry[])[0].opened_at;
    await call(mock, 'POST', '/api/open', { path: 'C:/w/box.FCStd' });
    const second = ((await call(mock, 'GET', '/api/models')).body as ModelListEntry[])[0].opened_at;
    expect(second).not.toBe(first);
    const put = await call(mock, 'PUT', `/api/models/${id}/assembly`, { schema_version: 1 });
    expect(put.status).toBe(400);
    expect(put.body.error).toContain('not been exported');
  });

  it('a linked model whose CAD file is gone: 200 with the warning, or 500 without an export', async () => {
    const mock = new MockApi();
    const a = mock.addModel({ title: 'gone with cache', sourceMissing: 'gone.FCStd' });
    const b = mock.addModel({ title: 'gone no cache', sourceMissing: 'nothing.FCStd', hasEarlierExport: false });
    expect((await call(mock, 'GET', `/api/models/${a}`)).body.warnings).toEqual(['Source file not found: gone.FCStd.']);
    expect(await call(mock, 'GET', `/api/models/${b}`)).toMatchObject({ status: 500, body: { error: sourceMissingMessage('nothing.FCStd') } });
  });

  it('an upload by an older exporter is served with the warning', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'old upload', origin: 'upload', olderExporter: true });
    expect((await call(mock, 'GET', `/api/models/${id}`)).body.warnings).toEqual([OLDER_EXPORTER_WARNING]);
  });
});

describe('MockApi: upload', () => {
  const cad = utf8Encode('fake CAD bytes');

  it('refuses invalid sets with the shared messages', async () => {
    const mock = new MockApi();
    expect((await upload(mock, [{ name: 'a.FCStd', data: cad }, { name: 'b.step', data: cad }])).body.error).toBe(REFUSE_MULTIPLE_CAD);
    expect((await upload(mock, [{ name: 'a.FCStd', data: cad }, { name: 'b.stl', data: cad }])).body.error).toBe(REFUSE_CAD_WITH_MESH);
    expect((await upload(mock, [{ name: 'plate.3mf', data: cad }])).body.error).toBe(REFUSE_UNSUPPORTED);
    expect((await upload(mock, [{ name: 'x.assembly.json', data: '{"schema_version":1}' }])).body.error).toBe(REFUSE_ASSEMBLY_WITHOUT_MODEL);
    expect(await upload(mock, [{ name: 'a.stl', data: cad }])).toMatchObject({ status: 400, body: { error: MOCK_MESSAGES.meshUpload } });
    expect((await call(mock, 'GET', '/api/models')).body).toEqual([]);
  });

  it('exports, registers, serves the assembly that came along; same bytes again run no export', async () => {
    const mock = new MockApi({ uploadDelayMs: 50 });
    const started = Date.now();
    const r = await upload(mock, [
      { name: 'My_Box.FCStd', data: cad },
      { name: 'My_Box.assembly.json', data: '\uFEFF{"schema_version": 1, "hidden_parts": ["Lid", "Ghost"]}' },
    ]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
    expect(r).toEqual({ status: 200, body: { id: uploadModelId('My_Box.FCStd', cad).id } });
    const got = await call(mock, 'GET', `/api/models/${r.body.id}`);
    expect(got.body).toMatchObject({ title: 'My Box', assembly: { schema_version: 1, hidden_parts: ['Lid'] } });
    expect(got.body.warnings).toEqual(['assembly: Unknown part "Ghost" in hidden_parts; ignored.']);
    expect((await call(mock, 'GET', '/api/models')).body[0]).toMatchObject({ id: r.body.id, origin: 'upload' });
    expect(mock.exportRuns(r.body.id)).toBe(1);
    expect((await upload(mock, [{ name: 'My_Box.FCStd', data: cad }])).body.id).toBe(r.body.id);
    expect(mock.exportRuns(r.body.id)).toBe(1);
  });

  it('413 over 200 MB; 500 with the exporter message on failure, nothing registered', async () => {
    const mock = new MockApi({ uploadError: 'Not a FreeCAD document.' });
    expect((await upload(mock, [{ name: 'a.FCStd', data: cad }], { 'content-length': String(201 * 1024 * 1024) })).status).toBe(413);
    expect(await upload(mock, [{ name: 'a.FCStd', data: cad }])).toEqual({ status: 500, body: { error: 'Not a FreeCAD document.' } });
    expect((await call(mock, 'GET', '/api/models')).body).toEqual([]);
  });
});

describe('MockApi: meshes', () => {
  function meshModel(): { model: Model; glb: Uint8Array } {
    const glb = writeGlb([{ id: 'gear', positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: Uint32Array.from([0, 1, 2]) }]);
    const model: Model = {
      schema_version: 1,
      id: meshModelId('gear', glb),
      title: 'gear',
      kind: 'mesh',
      units: 'mm',
      glb: 'model.glb',
      fingerprint: sha256Hex(glb),
      exporter_version: 0,
      bbox: { min: [0, 0, 0], max: [1, 1, 0] },
      parts: [{ id: 'gear', label: 'gear.stl', bbox: { min: [0, 0, 0], max: [1, 1, 0] }, triangles: 1, has_edges: false }],
      assembly: null,
      warnings: [],
    };
    return { model, glb };
  }

  async function post(mock: MockApi, model: unknown, glb: Uint8Array, assembly?: string) {
    const fields = [
      { name: 'model', data: JSON.stringify(model) },
      { name: 'glb', filename: 'model.glb', data: glb },
      ...(assembly ? [{ name: 'assembly', data: assembly }] : []),
    ];
    const mp = buildMultipart(fields);
    const res = await mock.handle({ method: 'POST', url: '/api/meshes', headers: { 'content-type': mp.contentType }, body: mp.body });
    return { status: res.status, body: body(res) };
  }

  it('stores a valid mesh model idempotently and serves it with its assembly', async () => {
    const mock = new MockApi();
    const { model, glb } = meshModel();
    expect(await post(mock, model, glb, '{"schema_version": 1, "placements": {"gear": {"translate": [1, 0, 0]}}}')).toEqual({ status: 200, body: { id: model.id } });
    expect(await post(mock, model, glb)).toEqual({ status: 200, body: { id: model.id } });
    expect((await call(mock, 'GET', '/api/models')).body).toHaveLength(1);
    const got = await call(mock, 'GET', `/api/models/${model.id}`);
    expect(got.body).toMatchObject({ kind: 'mesh', assembly: { placements: { gear: { translate: [1, 0, 0] } } } });
    const g = await mock.handle({ method: 'GET', url: `/data/${model.id}/model.glb` });
    expect(sha256Hex(g.body!)).toBe(model.fingerprint);
  });

  it('refuses an invalid GLB, a wrong id and a non-null assembly', async () => {
    const mock = new MockApi();
    const { model, glb } = meshModel();
    expect((await post(mock, model, glb.slice(0, 40))).status).toBe(400);
    expect((await post(mock, { ...model, id: 'gear-00000000' }, glb)).status).toBe(400);
    expect((await post(mock, { ...model, assembly: { schema_version: 1 } }, glb)).status).toBe(400);
    expect((await post(mock, { ...model, fingerprint: 'a'.repeat(64) }, glb)).status).toBe(400);
    expect((await call(mock, 'GET', '/api/models')).body).toEqual([]);
  });
});

describe('MockApi: assembly override', () => {
  it('PUT validates and the next GET carries it; unknown parts are warnings; schema errors are 400', async () => {
    const mock = new MockApi();
    const put = await call(mock, 'PUT', '/api/models/fixture-two-boxes/assembly', { schema_version: 1, hidden_parts: ['Lid', 'Ghost'] });
    expect(put).toEqual({
      status: 200,
      body: { assembly: { schema_version: 1, hidden_parts: ['Lid'] }, warnings: ['Unknown part "Ghost" in hidden_parts; ignored.'] },
      raw: put.raw,
    });
    const got = await call(mock, 'GET', '/api/models/fixture-two-boxes');
    expect(got.body.assembly).toEqual({ schema_version: 1, hidden_parts: ['Lid'] });
    expect(got.body.warnings).toEqual(['assembly: Unknown part "Ghost" in hidden_parts; ignored.']);
    const bad = await call(mock, 'PUT', '/api/models/fixture-two-boxes/assembly', { schema_version: 1, steps: 3 });
    expect(bad).toMatchObject({ status: 400, body: { error: 'steps: must be an array' } });
    expect(mock.getOverride('fixture-two-boxes')).toEqual({ schema_version: 1, hidden_parts: ['Lid', 'Ghost'] });
  });

  it('the override replaces the input file whole; DELETE brings the input back', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'with input', inputAssembly: { schema_version: 1, hidden_parts: ['Lid'], reference_parts: ['Base'] } });
    await call(mock, 'PUT', `/api/models/${id}/assembly`, { schema_version: 1, reference_parts: ['Lid'] });
    expect((await call(mock, 'GET', `/api/models/${id}`)).body.assembly).toEqual({ schema_version: 1, reference_parts: ['Lid'] });
    const del = await call(mock, 'DELETE', `/api/models/${id}/assembly`);
    expect(del.body).toEqual({ assembly: { schema_version: 1, hidden_parts: ['Lid'], reference_parts: ['Base'] }, warnings: [] });
    expect((await call(mock, 'GET', `/api/models/${id}`)).body.assembly).toEqual(del.body.assembly);
    expect(mock.exportRuns(id)).toBe(0);
  });

  it('a corrupt input file is a warning, not an error; {"schema_version": 1} is accepted', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'corrupt', inputAssembly: '{"schema_version": 1,' });
    const got = await call(mock, 'GET', `/api/models/${id}`);
    expect(got.status).toBe(200);
    expect(got.body.assembly).toBeNull();
    expect(got.body.warnings).toEqual(['assembly: The assembly file is not valid JSON and was ignored.']);
    const schemaBad = mock.addModel({ title: 'schema bad', inputAssembly: { schema_version: 1, colours: 1 } });
    expect((await call(mock, 'GET', `/api/models/${schemaBad}`)).body.warnings).toEqual(['assembly: The assembly file was ignored: assembly: unknown key "colours"']);
    expect((await call(mock, 'PUT', `/api/models/${id}/assembly`, { schema_version: 1 })).body).toEqual({ assembly: { schema_version: 1 }, warnings: [] });
  });

  it('DELETE model answers 204 and the model is gone', async () => {
    const mock = new MockApi();
    const id = mock.addModel({ title: 'remove me' });
    const r = await mock.handle({ method: 'DELETE', url: `/api/models/${id}` });
    expect(r).toEqual({ status: 204, headers: {}, body: null });
    expect((await call(mock, 'GET', `/api/models/${id}`)).status).toBe(404);
    expect(mock.hasModel(id)).toBe(false);
  });
});

describe('multipart helpers', () => {
  it('round-trip files and text fields, including binary data', () => {
    const bin = Uint8Array.from([0, 13, 10, 45, 45, 255]);
    const mp = buildMultipart([
      { name: 'files', filename: 'a b.FCStd', data: bin },
      { name: 'model', data: '{"x":"ü"}' },
    ]);
    const parts = parseMultipart(mp.contentType, mp.body)!;
    expect(parts.map((p) => [p.name, p.filename])).toEqual([
      ['files', 'a b.FCStd'],
      ['model', undefined],
    ]);
    expect([...parts[0].data]).toEqual([...bin]);
    expect(utf8Decode(parts[1].data)).toBe('{"x":"ü"}');
    expect(parseMultipart('application/json', mp.body)).toBeNull();
  });
});
