// Assembly selection, PUT and DELETE (b-server.md test 6).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { stableOrder } from './assembly';
import { ResponseRecorder, exporterRuns, makeTestDirs, setFakeExporter, startTestServer, waitFor, writeCad } from './testSupport';

const dirs = makeTestDirs('server-assembly');
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
beforeEach(() => setFakeExporter(dirs));

const json = (method: 'PUT' | 'POST', url: string, data: unknown) =>
  rec.inject(app, { method, url, headers: { 'content-type': 'application/json' }, payload: typeof data === 'string' ? data : JSON.stringify(data) });
const getModel = (id: string) => rec.inject(app, { url: `/api/models/${id}` });

/** A linked model (fake export: parts Base and Lid), with an optional input assembly file. */
async function linked(name: string, input?: string): Promise<{ id: string; inputFile: string }> {
  const cad = writeCad(dirs, `${name}/${name}.FCStd`);
  const inputFile = `${dirs.projects}/${name}/${name}.assembly.json`;
  if (input !== undefined) writeFileSync(inputFile, input);
  const id = (await json('POST', '/api/open', { path: cad })).json().id;
  expect((await getModel(id)).statusCode).toBe(202);
  await waitFor(async () => (await rec.inject(app, { url: `/api/models/${id}/status` })).json().state !== 'exporting');
  expect((await getModel(id)).statusCode).toBe(200);
  return { id, inputFile };
}

describe('assembly', () => {
  it('a valid PUT is returned by the next GET, without an exporter run', async () => {
    const { id } = await linked('put_ok');
    const runs = exporterRuns(dirs);
    const body = { steps: [{ title: 'Lid on', parts: ['Lid'], approach: { direction: [0, 0, 1], distance: 30 } }], schema_version: 1 };
    const r = await json('PUT', `/api/models/${id}/assembly`, body);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ assembly: { schema_version: 1, steps: body.steps }, warnings: [] });
    const m = (await getModel(id)).json();
    expect(m.assembly).toEqual({ schema_version: 1, steps: body.steps });
    expect(m.warnings).toEqual([]);
    expect(exporterRuns(dirs)).toBe(runs);
    const file = readFileSync(`${dirs.overridesDir}/${id}.json`, 'utf8');
    expect(file).toBe(`${JSON.stringify(stableOrder(body), null, 2)}\n`);
    expect(file.indexOf('schema_version')).toBeLessThan(file.indexOf('steps'));
  });

  it('schema-invalid data is 400 with readable text', async () => {
    const { id } = await linked('put_bad');
    const r = await json('PUT', `/api/models/${id}/assembly`, { schema_version: 2, steps: 'no' });
    expect(r.statusCode).toBe(400);
    expect(typeof r.json().error).toBe('string');
    expect(r.json().error.length).toBeGreaterThan(5);
    expect((await json('PUT', `/api/models/${id}/assembly`, '{oops')).statusCode).toBe(400);
    expect(existsSync(`${dirs.overridesDir}/${id}.json`)).toBe(false);
    expect((await json('PUT', '/api/models/unknown-12345678/assembly', { schema_version: 1 })).statusCode).toBe(404);
  });

  it('an unknown part is 200 with a warning and absent from the result', async () => {
    const { id } = await linked('put_unknown');
    const r = await json('PUT', `/api/models/${id}/assembly`, { schema_version: 1, reference_parts: ['Lid', 'Ghost'] });
    expect(r.statusCode).toBe(200);
    expect(r.json().assembly).toEqual({ schema_version: 1, reference_parts: ['Lid'] });
    expect(r.json().warnings).toEqual(['Unknown part "Ghost" in reference_parts; ignored.']);
    const m = (await getModel(id)).json();
    expect(m.assembly).toEqual({ schema_version: 1, reference_parts: ['Lid'] });
    expect(m.warnings).toEqual(['assembly: Unknown part "Ghost" in reference_parts; ignored.']);
  });

  it('the override replaces the input file whole; after DELETE the input file applies again', async () => {
    const input = { schema_version: 1, hidden_parts: ['Base'], explode: { Lid: { direction: [0, 0, 1], distance: 10 } } };
    const { id } = await linked('both', JSON.stringify(input));
    expect((await getModel(id)).json().assembly).toEqual(input);
    const override = { schema_version: 1, reference_parts: ['Base'] };
    expect((await json('PUT', `/api/models/${id}/assembly`, override)).statusCode).toBe(200);
    const m = (await getModel(id)).json();
    expect(m.assembly).toEqual(override);
    expect(m.assembly).not.toHaveProperty('hidden_parts');
    expect(m.assembly).not.toHaveProperty('explode');
    const del = await rec.inject(app, { method: 'DELETE', url: `/api/models/${id}/assembly` });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ assembly: input, warnings: [] });
    expect((await getModel(id)).json().assembly).toEqual(input);
    expect(existsSync(`${dirs.overridesDir}/${id}.json`)).toBe(false);
    expect((await rec.inject(app, { method: 'DELETE', url: '/api/models/unknown-12345678/assembly' })).statusCode).toBe(404);
  });

  it('DELETE without an input file answers a null assembly', async () => {
    const { id } = await linked('noinput');
    await json('PUT', `/api/models/${id}/assembly`, { schema_version: 1 });
    expect((await rec.inject(app, { method: 'DELETE', url: `/api/models/${id}/assembly` })).json()).toEqual({ assembly: null, warnings: [] });
  });

  it('a corrupt assembly file gives a warning, not an error', async () => {
    const { id, inputFile } = await linked('corrupt', '{"schema_version": 1, "steps": [');
    const r = await getModel(id);
    expect(r.statusCode).toBe(200);
    expect(r.json().assembly).toBeNull();
    expect(r.json().warnings).toEqual(['assembly: The assembly file is not valid JSON and was ignored.']);
    writeFileSync(inputFile, JSON.stringify({ schema_version: 1, bogus: true }));
    const r2 = await getModel(id);
    expect(r2.statusCode).toBe(200);
    expect(r2.json().assembly).toBeNull();
    expect(r2.json().warnings[0]).toMatch(/^assembly: The assembly file was ignored: /);
    // A BOM is tolerated.
    writeFileSync(inputFile, `﻿${JSON.stringify({ schema_version: 1, hidden_parts: ['Lid'] })}`);
    expect((await getModel(id)).json().assembly).toEqual({ schema_version: 1, hidden_parts: ['Lid'] });
  });

  it('accepts {"schema_version": 1}', async () => {
    const { id } = await linked('minimal');
    const r = await json('PUT', `/api/models/${id}/assembly`, { schema_version: 1 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ assembly: { schema_version: 1 }, warnings: [] });
    expect((await getModel(id)).json().assembly).toEqual({ schema_version: 1 });
  });

  it('fixtures: the embedded assembly is the base, an override replaces it, DELETE restores it', async () => {
    const base = (await getModel('fixture-two-boxes')).json().assembly;
    expect(base.steps).toHaveLength(2);
    expect((await json('PUT', '/api/models/fixture-two-boxes/assembly', { schema_version: 1, hidden_parts: ['Lid'] })).statusCode).toBe(200);
    expect((await getModel('fixture-two-boxes')).json().assembly).toEqual({ schema_version: 1, hidden_parts: ['Lid'] });
    const del = await rec.inject(app, { method: 'DELETE', url: '/api/models/fixture-two-boxes/assembly' });
    expect(del.json()).toEqual({ assembly: base, warnings: [] });
    expect((await getModel('fixture-two-boxes')).json().assembly).toEqual(base);
  });
});
