// Fingerprints and the loading protocol (b-server.md tests 4 and 5).

import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { validateModelDir } from '../scripts/validate-model';
import { linkedFingerprint } from './fingerprint';
import { ResponseRecorder, changeFile, exporterRuns, makeTestDirs, setFakeExporter, startTestServer, waitFor, writeCad } from './testSupport';

const dirs = makeTestDirs('server-loading');
const rec = new ResponseRecorder();
const app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});
beforeEach(() => setFakeExporter(dirs));

const open = async (path: string): Promise<string> =>
  (await rec.inject(app, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ path }) })).json().id;
const getModel = (id: string) => rec.inject(app, { url: `/api/models/${id}` });
const status = async (id: string) => (await rec.inject(app, { url: `/api/models/${id}/status` })).json();
const settled = (id: string) => waitFor(async () => (await status(id)).state !== 'exporting');

/** Opens and exports a linked model once; returns its id. */
async function exported(rel: string): Promise<{ id: string; cad: string }> {
  const cad = writeCad(dirs, rel);
  const id = await open(cad);
  expect((await getModel(id)).statusCode).toBe(202);
  await settled(id);
  expect((await getModel(id)).statusCode).toBe(200);
  return { id, cad };
}

describe('fingerprint', () => {
  it('changes with the CAD file size or modification time, not with the assembly file', () => {
    const cad = writeCad(dirs, 'fp/Part.FCStd', 'abc');
    const fp0 = linkedFingerprint(cad, 1)!;
    expect(fp0).toMatch(/^[0-9a-f]{64}$/);
    expect(linkedFingerprint(cad, 1)).toBe(fp0);
    expect(linkedFingerprint(cad, 2)).not.toBe(fp0);

    writeFileSync(`${dirs.projects}/fp/Part.assembly.json`, '{"schema_version": 1}');
    expect(linkedFingerprint(cad, 1)).toBe(fp0);

    const t = new Date('2025-01-01T00:00:00Z');
    utimesSync(cad, t, t);
    const fp1 = linkedFingerprint(cad, 1)!;
    expect(fp1).not.toBe(fp0);
    utimesSync(cad, t, new Date(t.getTime() + 1));
    const fp2 = linkedFingerprint(cad, 1)!;
    expect(fp2).not.toBe(fp1);
    writeFileSync(cad, 'abcd');
    utimesSync(cad, t, new Date(t.getTime() + 1));
    expect(linkedFingerprint(cad, 1)).not.toBe(fp2);
    expect(linkedFingerprint(`${dirs.projects}/fp/missing.FCStd`, 1)).toBeNull();
  });

  it('an assembly file change does not make a linked model stale', async () => {
    const { id, cad } = await exported('fp2/Box.FCStd');
    const runs = exporterRuns(dirs);
    writeFileSync(cad.replace(/\.FCStd$/, '.assembly.json'), '{"schema_version": 1, "hidden_parts": ["Lid"]}');
    const r = await getModel(id);
    expect(r.statusCode).toBe(200);
    expect(r.json().assembly).toEqual({ schema_version: 1, hidden_parts: ['Lid'] });
    expect(exporterRuns(dirs)).toBe(runs);
  });
});

describe('loading protocol', () => {
  it('a stale model answers 202, status exporting during the run, then 200 with a valid model', async () => {
    setFakeExporter(dirs, { delayMs: 800 });
    const cad = writeCad(dirs, 'slow/Slow_part.FCStd');
    const id = await open(cad);
    const t0 = Date.now();
    const first = await getModel(id);
    expect(Date.now() - t0).toBeLessThan(700);
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ state: 'exporting' });
    expect(await status(id)).toEqual({ state: 'exporting' });
    expect((await getModel(id)).statusCode).toBe(202);
    await settled(id);
    expect(await status(id)).toEqual({ state: 'ready' });
    const r = await getModel(id);
    expect(r.statusCode).toBe(200);
    expect(r.json().id).toBe(id);
    expect(r.json().title).toBe('Slow part');
    expect(r.json().fingerprint).toBe(linkedFingerprint(cad.replace(/\\/g, '/'), app.pv.exporterVersion));
    expect(validateModelDir(`${dirs.dataDir}/${id}`)).toEqual([]);
    expect(existsSync(`${dirs.dataDir}/_jobs/${id}.json`)).toBe(true);
    expect(readFileSync(`${dirs.dataDir}/_logs/${id}.log`, 'utf8')).toContain('fake exporter');
  });

  it('two concurrent requests cause one exporter run', async () => {
    setFakeExporter(dirs, { delayMs: 300 });
    const id = await open(writeCad(dirs, 'concurrent/Twice.FCStd'));
    const before = exporterRuns(dirs);
    const [a, b] = await Promise.all([getModel(id), getModel(id)]);
    expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
    await settled(id);
    expect((await getModel(id)).statusCode).toBe(200);
    expect(exporterRuns(dirs) - before).toBe(1);
  });

  it('never runs more than two exporter processes', async () => {
    setFakeExporter(dirs, { delayMs: 1500 });
    const ids = [];
    for (const n of ['One', 'Two', 'Three']) ids.push(await open(writeCad(dirs, `limit/${n}.FCStd`)));
    const before = exporterRuns(dirs);
    app.pv.queue.peakProcesses = 0;
    for (const id of ids) expect((await getModel(id)).statusCode).toBe(202);
    // The fake exporter counts a run as it starts, before its delay: wait for two starts (process
    // start-up is slow on a busy machine), then the third must still be waiting for a free slot.
    await waitFor(() => exporterRuns(dirs) - before >= 2);
    expect(exporterRuns(dirs) - before).toBe(2);
    expect(await Promise.all(ids.map(status))).toEqual(ids.map(() => ({ state: 'exporting' })));
    for (const id of ids) await settled(id);
    expect(exporterRuns(dirs) - before).toBe(3);
    expect(app.pv.queue.peakProcesses).toBe(2);
    for (const id of ids) expect((await getModel(id)).statusCode).toBe(200);
  });

  it('a failing exporter with an earlier export answers 200 with the warning, and is not retried until the file changes', async () => {
    const { id, cad } = await exported('fail/Kept.FCStd');
    changeFile(cad);
    setFakeExporter(dirs, { fail: 'Shape is broken.' });
    const runs = exporterRuns(dirs);
    expect((await getModel(id)).statusCode).toBe(202);
    await settled(id);
    expect(await status(id)).toEqual({ state: 'error', message: 'Shape is broken.' });
    const r = await getModel(id);
    expect(r.statusCode).toBe(200);
    expect(r.json().warnings).toEqual(['Export failed: Shape is broken. Showing the last good export.']);
    expect((await getModel(id)).statusCode).toBe(200);
    expect(await status(id)).toEqual({ state: 'error', message: 'Shape is broken.' });
    expect(exporterRuns(dirs)).toBe(runs + 1);

    setFakeExporter(dirs);
    changeFile(cad);
    expect((await getModel(id)).statusCode).toBe(202);
    await settled(id);
    const fresh = await getModel(id);
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().warnings).toEqual([]);
    expect(exporterRuns(dirs)).toBe(runs + 2);
  });

  it('a failing exporter without an earlier export answers 500 with its message', async () => {
    setFakeExporter(dirs, { fail: 'Nothing to export.' });
    const id = await open(writeCad(dirs, 'fail2/New.FCStd'));
    expect((await getModel(id)).statusCode).toBe(202);
    await settled(id);
    const r = await getModel(id);
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: 'Nothing to export.' });
    const runs = exporterRuns(dirs);
    expect((await getModel(id)).statusCode).toBe(500);
    expect(exporterRuns(dirs)).toBe(runs);
    expect(existsSync(`${dirs.dataDir}/${id}/model.json`)).toBe(false);
  });

  it('a failed export is retried after a restart', async () => {
    setFakeExporter(dirs, { fail: '1' });
    const id = await open(writeCad(dirs, 'fail3/Again.FCStd'));
    expect((await getModel(id)).statusCode).toBe(202);
    await settled(id);
    expect((await getModel(id)).statusCode).toBe(500);
    setFakeExporter(dirs);
    const app2 = await startTestServer(dirs);
    try {
      expect((await rec.inject(app2, { url: `/api/models/${id}` })).statusCode).toBe(202);
      await waitFor(async () => (await rec.inject(app2, { url: `/api/models/${id}/status` })).json().state !== 'exporting');
      expect((await rec.inject(app2, { url: `/api/models/${id}` })).statusCode).toBe(200);
    } finally {
      await app2.close();
    }
  });

  it('a deleted linked file serves the old cache with a warning, or 500 without one', async () => {
    const { id, cad } = await exported('gone/Vanished_part.FCStd');
    rmSync(cad);
    const r = await getModel(id);
    expect(r.statusCode).toBe(200);
    expect(r.json().warnings).toEqual(['Source file not found: Vanished_part.FCStd.']);
    expect(await status(id)).toEqual({ state: 'ready' });

    const cad2 = writeCad(dirs, 'gone/Never.FCStd');
    const id2 = await open(cad2);
    rmSync(cad2);
    const r2 = await getModel(id2);
    expect(r2.statusCode).toBe(500);
    expect(r2.json()).toEqual({ error: 'Source file not found: Never.FCStd.' });
    expect(await status(id2)).toEqual({ state: 'error', message: 'Source file not found: Never.FCStd.' });
  });

  it('a hung exporter is stopped after the timeout and the failure is recorded', async () => {
    const app3 = await startTestServer(dirs, { exportTimeoutMs: 400 });
    try {
      setFakeExporter(dirs, { delayMs: 5000 });
      const id = (await rec.inject(app3, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ path: writeCad(dirs, 'hang/Hung.FCStd') }) })).json().id;
      expect((await rec.inject(app3, { url: `/api/models/${id}` })).statusCode).toBe(202);
      await waitFor(async () => (await rec.inject(app3, { url: `/api/models/${id}/status` })).json().state !== 'exporting', 5000);
      const s = (await rec.inject(app3, { url: `/api/models/${id}/status` })).json();
      expect(s.state).toBe('error');
      expect(s.message).toMatch(/took longer than/);
      expect((await rec.inject(app3, { url: `/api/models/${id}` })).statusCode).toBe(500);
    } finally {
      await app3.close();
    }
  });

  it('an upload made by an older exporter version is served with a warning and not re-exported', async () => {
    const { buildMultipart } = await import('../web/e2e/support/mockApi');
    const { contentType, body } = buildMultipart([{ name: 'files', filename: 'Old.FCStd', data: 'old bytes' }]);
    const up = await rec.inject(app, { method: 'POST', url: '/api/upload', headers: { 'content-type': contentType }, payload: Buffer.from(body) });
    expect(up.statusCode).toBe(200);
    const id = up.json().id;
    const app4 = await startTestServer(dirs, { exporterVersion: app.pv.exporterVersion + 1 });
    try {
      const runs = exporterRuns(dirs);
      const r = await rec.inject(app4, { url: `/api/models/${id}` });
      expect(r.statusCode).toBe(200);
      expect(r.json().warnings).toEqual(['Exported by an older version of the viewer. Drop the file again to refresh it.']);
      expect(exporterRuns(dirs)).toBe(runs);
    } finally {
      await app4.close();
    }
  });
});
