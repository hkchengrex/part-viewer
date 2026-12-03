// Path resolution, identity and the registry (b-server.md tests 1 to 3).

import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/hash';
import { buildMultipart } from '../web/e2e/support/mockApi';
import { OPEN_MESSAGES, scrubPaths } from './paths';
import { ResponseRecorder, makeTestDirs, pathLeaks, setFakeExporter, startTestServer, waitFor, writeCad } from './testSupport';

const dirs = makeTestDirs('server-open');
setFakeExporter(dirs);
const rec = new ResponseRecorder();
let app = await startTestServer(dirs);
afterAll(async () => {
  await app.close();
  expect(rec.leaks([dirs.root])).toEqual([]);
});

const open = (path: unknown) =>
  rec.inject(app, { method: 'POST', url: '/api/open', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ path }) });

describe('POST /api/open: path resolution', () => {
  it('opens a CAD file directly', async () => {
    const cad = writeCad(dirs, 'single/Holder.FCStd');
    const r = await open(cad);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: `holder-${sha256Hex(new TextEncoder().encode(cad.toLowerCase())).slice(0, 8)}` });
  });

  it('opens a folder that holds exactly one CAD file', async () => {
    const cad = writeCad(dirs, 'folder1/Bracket.step');
    writeFileSync(`${dirs.projects}/folder1/notes.txt`, 'x');
    mkdirSync(`${dirs.projects}/folder1/sub`, { recursive: true });
    writeFileSync(`${dirs.projects}/folder1/sub/Other.FCStd`, 'x');
    const byFolder = await open(`${dirs.projects}/folder1`);
    expect(byFolder.statusCode).toBe(200);
    expect(byFolder.json()).toEqual((await open(cad)).json());
  });

  it('refuses a folder with two CAD files, listing both names only', async () => {
    writeCad(dirs, 'two/A_part.FCStd');
    writeCad(dirs, 'two/b part.stp');
    const r = await open(`${dirs.projects}/two`);
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('The folder contains more than one CAD file: A_part.FCStd, b part.stp. Open one of them.');
  });

  it('refuses a folder with no CAD file', async () => {
    mkdirSync(`${dirs.projects}/empty`, { recursive: true });
    writeFileSync(`${dirs.projects}/empty/readme.md`, 'x');
    const r = await open(`${dirs.projects}/empty`);
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe(OPEN_MESSAGES.folderNoCad);
  });

  it('refuses a relative path and a nonexistent path without repeating it', async () => {
    const rel = await open('projects/single/Holder.FCStd');
    expect(rel.statusCode).toBe(400);
    expect(rel.json().error).toBe(OPEN_MESSAGES.notAbsolute);
    const missing = await open(`${dirs.projects}/nowhere/Gone.FCStd`);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toBe(OPEN_MESSAGES.notFound);
    expect(missing.json().error).not.toContain('Gone');
    expect((await open(42)).statusCode).toBe(400);
    const notCad = writeCad(dirs, 'single/readme.txt');
    expect((await open(notCad)).json().error).toBe(OPEN_MESSAGES.notCad);
  });

  it('gives the same id for the same path in different letter case and keeps one entry', async () => {
    const cad = writeCad(dirs, 'case/Mixed_Case.FCStd');
    const a = (await open(cad)).json().id;
    const b = (await open(cad.toUpperCase())).json().id;
    const c = (await open(cad.replace(/\//g, '\\'))).json().id;
    expect(b).toBe(a);
    expect(c).toBe(a);
    const list = (await rec.inject(app, { url: '/api/models' })).json() as { id: string }[];
    expect(list.filter((e) => e.id === a)).toHaveLength(1);
  });

  it('picks up the sibling <stem>.assembly.json and no other JSON file', async () => {
    const cad = writeCad(dirs, 'withasm/Lidded_box.FCStd');
    writeFileSync(`${dirs.projects}/withasm/other.json`, JSON.stringify({ schema_version: 1, hidden_parts: ['Base'] }));
    writeFileSync(`${dirs.projects}/withasm/lidded_box.json`, JSON.stringify({ schema_version: 1, hidden_parts: ['Base'] }));
    const id = (await open(cad)).json().id;
    expect((await rec.inject(app, { url: `/api/models/${id}` })).statusCode).toBe(202);
    await waitFor(async () => (await rec.inject(app, { url: `/api/models/${id}/status` })).json().state !== 'exporting');
    const first = (await rec.inject(app, { url: `/api/models/${id}` })).json();
    expect(first.assembly).toBeNull();
    writeFileSync(`${dirs.projects}/withasm/Lidded_box.assembly.json`, JSON.stringify({ schema_version: 1, reference_parts: ['Lid'] }));
    const second = (await rec.inject(app, { url: `/api/models/${id}` })).json();
    expect(second.assembly).toEqual({ schema_version: 1, reference_parts: ['Lid'] });
  });
});

describe('identity', () => {
  it('titles and ids, written out literally', async () => {
    const cad = writeCad(dirs, 'ids/Grüße_Halter-v2.FCStd');
    const r = (await open(cad)).json();
    expect(r.id).toBe(`gr-e-halter-v2-${sha256Hex(new TextEncoder().encode(cad.toLowerCase())).slice(0, 8)}`);
    const entry = ((await rec.inject(app, { url: '/api/models' })).json() as { id: string; title: string }[]).find((e) => e.id === r.id);
    expect(entry?.title).toBe('Grüße Halter v2');

    // Uploads hash the bytes: "hello" has SHA-256 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.
    const { contentType, body } = buildMultipart([{ name: 'files', filename: 'Grüße_Halter.FCStd', data: 'hello' }]);
    const up = await rec.inject(app, { method: 'POST', url: '/api/upload', headers: { 'content-type': contentType }, payload: Buffer.from(body) });
    expect(up.json()).toEqual({ id: 'gr-e-halter-2cf24dba' });
    const { contentType: ct2, body: b2 } = buildMultipart([{ name: 'files', filename: '___.step', data: 'hello' }]);
    const up2 = await rec.inject(app, { method: 'POST', url: '/api/upload', headers: { 'content-type': ct2 }, payload: Buffer.from(b2) });
    expect(up2.json()).toEqual({ id: 'model-2cf24dba' });
  });

  it('scrubs paths from messages', () => {
    expect(scrubPaths('Cannot read C:/Users/someone/My Parts/box.FCStd.', ['C:/Users/someone/My Parts/box.FCStd'])).toBe('Cannot read box.FCStd.');
    expect(scrubPaths('failed at D:\\x\\y\\z.step: bad')).toBe('failed at z.step: bad');
  });

  it.each([
    ['space in the second folder', 'Cannot open C:/Users/sam/My Projects/parts/hinge.FCStd linked from box', 'Cannot open hinge.FCStd linked from box'],
    ['spaces at several depths', 'Cannot open C:/Users/Sam Lee/My Projects/old parts/v 2/hinge.FCStd linked from box', 'Cannot open hinge.FCStd linked from box'],
    ['space in the file name', 'Cannot open C:/My Projects/hinge lid.FCStd linked from box', 'Cannot open hinge lid.FCStd linked from box'],
    ['backslashes with spaces', 'Cannot open C:\\Users\\sam\\My Projects\\parts\\hinge.FCStd linked from box', 'Cannot open hinge.FCStd linked from box'],
    ['path at the end of the message', 'Missing link: D:\\Shared Work\\cad files\\base plate.step', 'Missing link: base plate.step'],
    ['path at the end with a full stop', 'Cannot read E:/a b/c d/part.FCStd.', 'Cannot read part.FCStd.'],
    ['UNC path with spaces', 'Cannot open \\\\nas\\Team Share\\My Projects\\hinge.FCStd linked from box', 'Cannot open hinge.FCStd linked from box'],
    ['forward-slash UNC path', 'Cannot open //nas/Team Share/hinge.FCStd now', 'Cannot open hinge.FCStd now'],
    ['quoted path', "ENOENT: no such file, open 'C:\\Program Files\\App Data\\index.html'", "ENOENT: no such file, open 'index.html'"],
    ['two paths in one message', 'copy C:/My Files/a b.txt to D:/Other Place/c.txt failed', 'copy a b.txt to c.txt failed'],
    ['file URL', 'at file:///C:/My Code/x y/server.ts:3:1', 'at server.ts:3:1'],
    ['folder path ending in a separator', 'Folder C:/Users/sam/My Projects/ is empty', 'Folder My Projects is empty'],
    ['path followed by a URL', 'Cannot open C:/a b/c.FCStd, see https://example.org/help', 'Cannot open c.FCStd, see https://example.org/help'],
    ['several lines', 'line one C:/a b/c.txt\nline two D:\\e f\\g.txt', 'line one c.txt\nline two g.txt'],
    ['no path', 'ready at 12:30, 3 mm, see https://example.org/a and/or b', 'ready at 12:30, 3 mm, see https://example.org/a and/or b'],
  ])('scrubs an unknown path: %s', (_name, input, expected) => {
    const out = scrubPaths(input);
    expect(out).toBe(expected);
    expect(pathLeaks(JSON.stringify({ error: out }))).toEqual([]);
    for (const folder of ['Users', 'My Projects', 'Team Share', 'Shared Work', 'old parts', 'App Data', 'Other Place']) {
      if (!expected.includes(folder)) expect(out).not.toContain(folder);
    }
  });
});

describe('registry', () => {
  it('lists newest first, updates opened_at on read and persists across a restart', async () => {
    const a = (await open(writeCad(dirs, 'reg/First.FCStd'))).json().id;
    const b = (await open(writeCad(dirs, 'reg/Second.FCStd'))).json().id;
    let list = (await rec.inject(app, { url: '/api/models' })).json() as { id: string; opened_at: string }[];
    expect(list.slice(0, 2).map((e) => e.id)).toEqual([b, a]);
    for (const e of list) expect(e.opened_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

    // Reading a model updates opened_at: export a, read it, and it moves to the top.
    expect((await rec.inject(app, { url: `/api/models/${a}` })).statusCode).toBe(202);
    await waitFor(async () => (await rec.inject(app, { url: `/api/models/${a}/status` })).json().state === 'ready' && !app.pv.queue.isRunning(a));
    const before = list.find((e) => e.id === a)!.opened_at;
    expect((await rec.inject(app, { url: `/api/models/${a}` })).statusCode).toBe(200);
    list = (await rec.inject(app, { url: '/api/models' })).json();
    expect(list[0].id).toBe(a);
    expect(list[0].opened_at > before).toBe(true);

    const withFixtures = (await rec.inject(app, { url: '/api/models?fixtures=1' })).json() as { id: string; origin: string }[];
    expect(withFixtures.slice(-2).map((e) => [e.id, e.origin])).toEqual([
      ['fixture-two-boxes', 'fixture'],
      ['fixture-extras', 'fixture'],
    ]);
    expect(withFixtures.slice(0, -2)).toEqual(list);

    await app.close();
    app = await startTestServer(dirs);
    const after = (await rec.inject(app, { url: '/api/models' })).json();
    expect(after).toEqual(list);
    expect((await rec.inject(app, { url: `/api/models/${a}` })).statusCode).toBe(200);
  });

  it('keeps absolute paths in the registry file only', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(`${dirs.dataDir}/registry.json`, 'utf8');
    expect(text).toContain(dirs.projects);
    for (const e of (await rec.inject(app, { url: '/api/models' })).json() as object[]) expect(Object.keys(e)).toEqual(['id', 'title', 'kind', 'origin', 'opened_at']);
  });
});

