// In-memory API mock for Playwright (contracts section 9). Every /api and /data request of a page is
// answered here, with the status codes, bodies and loading protocol of the contract's table, over the
// committed fixtures. Requests are recorded so tests can assert on them.
//
// Usage in a test tagged @mock (see mockFixture.ts for a ready-made fixture):
//   const mock = new MockApi();
//   const id = mock.addModel({ title: 'slow model', export: { polls: 3 } });   // GET -> 202, 3 x exporting, then 200
//   await mock.install(page);
//   await page.goto(`#/m/${id}`);
//   expect(mock.requestsTo('GET', `/api/models/${id}/status`)).toHaveLength(3);
//
// handle() holds all the logic and needs no browser; install() only connects it to page.route.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { isAbsolutePath } from '../../../shared/config';
import { sha256Hex } from '../../../shared/hash';
import { linkedModelId, meshModelId, modelId, uploadModelId } from '../../../shared/identity';
import { classifyInputSet } from '../../../shared/inputSet';
import { isCadName, needsTextForRole } from '../../../shared/roles';
import type { FileRecord } from '../../../shared/roles';
import { checkModelSchema } from '../../../shared/schemas';
import type { Assembly, Model, ModelKind, ModelListEntry, RegistryOrigin } from '../../../shared/types';
import { utf8Decode, utf8Encode } from '../../../shared/utf8';
import { validateAssembly } from '../../../shared/validateAssembly';
import { FIXTURES_DIR } from '../../../scripts/lib/node';
import { validateModelFiles } from '../../../scripts/validate-model';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Messages the mock answers with. The real server words its own; tests should not depend on these. */
export const MOCK_MESSAGES = {
  notFound: 'Model not found.',
  routeNotFound: 'Not found.',
  fixtureDelete: 'Fixtures cannot be removed.',
  tooLarge: 'The upload is larger than 200 MB.',
  meshUpload: 'Mesh files are opened in the browser, not uploaded.',
  pathNotAbsolute: 'The path must be an absolute path to a CAD file or to a folder holding one.',
  pathNotFound: 'No CAD file or folder was found at that path.',
  folderNoCad: 'The folder contains no CAD file (FCStd, STEP, STP).',
  badJson: 'The request body is not valid JSON.',
  notExported: 'The model has not been exported yet. Open it once, then save its assembly.',
} as const;

/** Warnings of contracts section 9, as the server words them. */
export const exportFailedWarning = (message: string) => `Export failed: ${message.replace(/\.+$/, '')}. Showing the last good export.`;
export const sourceMissingMessage = (fileName: string) => `Source file not found: ${fileName}.`;
export const OLDER_EXPORTER_WARNING = 'Exported by an older version of the viewer. Drop the file again to refresh it.';

export interface MockRequest {
  method: string;
  /** Absolute URL or path with query. */
  url: string;
  headers?: Record<string, string>;
  body?: Uint8Array | null;
}

export interface MockResponse {
  status: number;
  headers: Record<string, string>;
  /** null for 204 */
  body: Uint8Array | null;
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  status: number;
  /** Parsed JSON request body, when there was one. */
  json?: unknown;
  /** Multipart fields: field name to file name (files) or text length (text fields). */
  multipart?: { name: string; filename?: string; size: number }[];
  time: number;
}

/** A scripted export: `polls` status answers of 'exporting', then success, or failure with `error`. */
export interface ExportScript {
  polls?: number;
  error?: string;
}

export interface MockModelSeed {
  id?: string;
  title: string;
  kind?: ModelKind;
  origin?: RegistryOrigin;
  /** ISO time; defaults to now. */
  openedAt?: string;
  /** Geometry to copy (with this id and title); default fixture-two-boxes. Ignored when `model` and `glb` are given. */
  base?: 'fixture-two-boxes' | 'fixture-extras';
  model?: Model;
  glb?: Uint8Array;
  /** The model is stale: the next GET starts this export (202). */
  export?: ExportScript;
  /** An earlier good export exists. Default: true, or false when `export` is given. */
  hasEarlierExport?: boolean;
  /** Linked model whose CAD file is gone: its file name. */
  sourceMissing?: string;
  /** Upload made by an older exporter version. */
  olderExporter?: boolean;
  /** The input set's assembly file: raw text, or a value that is serialised. */
  inputAssembly?: string | unknown;
  /** An override as saved through PUT. */
  override?: unknown;
}

export interface MockApiOptions {
  /** Status polls answering 'exporting' for models opened by path. Default 2. */
  defaultExportPolls?: number;
  /** Delay before an upload answers, in ms. Default 0. */
  uploadDelayMs?: number;
  /** When set, uploads fail with 500 and this exporter message; nothing is registered. */
  uploadError?: string | null;
  /** Folder contents for POST /api/open with a folder path: absolute folder path to file names. */
  folders?: Record<string, string[]>;
  models?: MockModelSeed[];
}

interface Rec {
  entry: { id: string; title: string; kind: ModelKind; origin: RegistryOrigin; opened_at: string };
  model: Model;
  glb: Uint8Array;
  hasExport: boolean;
  pending: ExportScript | null;
  running: { pollsLeft: number; error?: string } | null;
  failure: string | null;
  sourceMissing?: string;
  olderExporter: boolean;
  inputAssembly: string | null;
  override: unknown;
  hasOverride: boolean;
  exportRuns: number;
}

interface Fixture {
  entry: ModelListEntry;
  model: Model;
  glb: Uint8Array;
  override: unknown;
  hasOverride: boolean;
}

interface Part {
  name: string;
  filename?: string;
  data: Uint8Array;
}

function loadFixtures(): Map<string, Fixture> {
  const index = JSON.parse(readFileSync(join(FIXTURES_DIR, 'index.json'), 'utf8')) as ModelListEntry[];
  const map = new Map<string, Fixture>();
  for (const entry of index) {
    map.set(entry.id, {
      entry,
      model: JSON.parse(readFileSync(join(FIXTURES_DIR, entry.id, 'model.json'), 'utf8')) as Model,
      glb: new Uint8Array(readFileSync(join(FIXTURES_DIR, entry.id, 'model.glb'))),
      override: undefined,
      hasOverride: false,
    });
  }
  return map;
}

function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** Parses a multipart/form-data body. Returns null when it is not one. */
export function parseMultipart(contentType: string | undefined, body: Uint8Array | null | undefined): Part[] | null {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
  if (!m || !body || !/multipart\/form-data/i.test(contentType ?? '')) return null;
  const boundary = utf8Encode(`--${m[1] ?? m[2]}`);
  const parts: Part[] = [];
  let pos = indexOf(body, boundary, 0);
  if (pos < 0) return null;
  for (;;) {
    pos += boundary.length;
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) break; // closing "--"
    pos += 2; // CRLF
    const headerEnd = indexOf(body, utf8Encode('\r\n\r\n'), pos);
    if (headerEnd < 0) return null;
    const headers = utf8Decode(body.subarray(pos, headerEnd));
    const next = indexOf(body, boundary, headerEnd + 4);
    if (next < 0) return null;
    const data = body.slice(headerEnd + 4, next - 2);
    const disp = /content-disposition:([^\r\n]*)/i.exec(headers)?.[1] ?? '';
    const name = /\bname="([^"]*)"/i.exec(disp)?.[1] ?? '';
    const filename = /\bfilename="([^"]*)"/i.exec(disp)?.[1];
    parts.push(filename === undefined ? { name, data } : { name, filename, data });
    pos = next;
  }
  return parts;
}

/** Builds a multipart/form-data body (for unit tests of handlers). */
export function buildMultipart(fields: { name: string; filename?: string; data: string | Uint8Array }[]): { contentType: string; body: Uint8Array } {
  const boundary = '----pvmock' + Math.random().toString(16).slice(2);
  const chunks: Uint8Array[] = [];
  for (const f of fields) {
    const disp = `form-data; name="${f.name}"${f.filename !== undefined ? `; filename="${f.filename}"` : ''}`;
    const type = f.filename !== undefined ? 'application/octet-stream' : 'text/plain; charset=utf-8';
    chunks.push(utf8Encode(`--${boundary}\r\nContent-Disposition: ${disp}\r\nContent-Type: ${type}\r\n\r\n`));
    chunks.push(typeof f.data === 'string' ? utf8Encode(f.data) : f.data);
    chunks.push(utf8Encode('\r\n'));
  }
  chunks.push(utf8Encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    body.set(c, p);
    p += c.length;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

function jsonResponse(status: number, value: unknown): MockResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: utf8Encode(JSON.stringify(value)),
  };
}

const error = (status: number, message: string) => jsonResponse(status, { error: message });

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export class MockApi {
  /** Every handled request, in order. */
  readonly requests: RecordedRequest[] = [];
  defaultExportPolls: number;
  uploadDelayMs: number;
  uploadError: string | null;
  folders: Record<string, string[]>;
  private readonly fixtures = loadFixtures();
  private readonly models = new Map<string, Rec>();
  private lastTime = 0;

  constructor(opts: MockApiOptions = {}) {
    this.defaultExportPolls = opts.defaultExportPolls ?? 2;
    this.uploadDelayMs = opts.uploadDelayMs ?? 0;
    this.uploadError = opts.uploadError ?? null;
    this.folders = opts.folders ?? {};
    for (const seed of opts.models ?? []) this.addModel(seed);
  }

  /** A strictly increasing ISO timestamp, so "newest first" is well defined. */
  private now(): string {
    const t = Math.max(Date.now(), this.lastTime + 1);
    this.lastTime = t;
    return new Date(t).toISOString();
  }

  /** Registers a model; returns its id. */
  addModel(seed: MockModelSeed): string {
    const base = this.fixtures.get(seed.base ?? 'fixture-two-boxes')!;
    const id = seed.id ?? modelId(seed.title, sha256Hex(utf8Encode(seed.title)));
    const glb = seed.glb ?? base.glb;
    const kind = seed.kind ?? seed.model?.kind ?? 'cad';
    const model: Model = seed.model
      ? { ...clone(seed.model), assembly: null }
      : { ...clone(base.model), id, title: seed.title, kind, fingerprint: sha256Hex(utf8Encode(`${id}`)), assembly: null, warnings: [] };
    const input = seed.inputAssembly;
    this.models.set(id, {
      entry: { id, title: seed.title, kind, origin: seed.origin ?? 'link', opened_at: seed.openedAt ?? this.now() },
      model,
      glb,
      hasExport: seed.hasEarlierExport ?? seed.export === undefined,
      pending: seed.export ? { ...seed.export } : null,
      running: null,
      failure: null,
      sourceMissing: seed.sourceMissing,
      olderExporter: seed.olderExporter ?? false,
      inputAssembly: input === undefined ? null : typeof input === 'string' ? input : JSON.stringify(input),
      override: seed.override,
      hasOverride: seed.override !== undefined,
      exportRuns: 0,
    });
    return id;
  }

  /** The source file changed: the next GET starts an export (with `script`), and a remembered failure is forgotten. */
  touchSource(id: string, script: ExportScript = {}): void {
    const rec = this.rec(id);
    rec.failure = null;
    rec.pending = { polls: script.polls ?? this.defaultExportPolls, error: script.error };
  }

  /** Sets or clears the input set's assembly file (raw text or a value to serialise). */
  setInputAssembly(id: string, assembly: string | unknown | null): void {
    this.rec(id).inputAssembly = assembly === null ? null : typeof assembly === 'string' ? assembly : JSON.stringify(assembly);
  }

  /** Marks a linked model's CAD file as gone (or back, with null). */
  setSourceMissing(id: string, fileName: string | null): void {
    this.rec(id).sourceMissing = fileName ?? undefined;
  }

  /** How many exports ran for a model (uploads included). */
  exportRuns(id: string): number {
    return this.models.get(id)?.exportRuns ?? 0;
  }

  /** The stored override of a model or fixture, or undefined. */
  getOverride(id: string): unknown {
    const r = this.models.get(id) ?? this.fixtures.get(id);
    return r?.hasOverride ? r.override : undefined;
  }

  /** The registry list as GET /api/models returns it. */
  listModels(withFixtures = false): ModelListEntry[] {
    const list: ModelListEntry[] = [...this.models.values()]
      .map((r) => ({ ...r.entry }))
      .sort((a, b) => (a.opened_at < b.opened_at ? 1 : a.opened_at > b.opened_at ? -1 : 0));
    if (withFixtures) list.push(...[...this.fixtures.values()].map((f) => ({ ...f.entry })));
    return list;
  }

  hasModel(id: string): boolean {
    return this.models.has(id);
  }

  /** Recorded requests with this method and exact path. */
  requestsTo(method: string, path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.method === method && r.path === path);
  }

  private rec(id: string): Rec {
    const r = this.models.get(id);
    if (!r) throw new Error(`MockApi: no model ${id}`);
    return r;
  }

  /** Connects the mock to every /api/ and /data/ request of a page or context. */
  async install(target: Page | BrowserContext): Promise<void> {
    await target.route(
      (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/data/'),
      async (route) => {
        const req = route.request();
        const res = await this.handle({ method: req.method(), url: req.url(), headers: req.headers(), body: req.postDataBuffer() });
        await route.fulfill({ status: res.status, headers: res.headers, body: res.body ? Buffer.from(res.body) : undefined });
      },
    );
  }

  /** Answers one request. */
  async handle(req: MockRequest): Promise<MockResponse> {
    const url = new URL(req.url, 'http://127.0.0.1');
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers ?? {})) headers[k.toLowerCase()] = v;
    const record: RecordedRequest = {
      method: req.method.toUpperCase(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      status: 0,
      time: Date.now(),
    };
    const ctype = headers['content-type'] ?? '';
    if (req.body && req.body.length && /json/i.test(ctype)) {
      try {
        record.json = JSON.parse(utf8Decode(req.body));
      } catch {
        // recorded without json
      }
    }
    const multipart = /multipart\/form-data/i.test(ctype) ? parseMultipart(ctype, req.body) : null;
    if (multipart) record.multipart = multipart.map((p) => ({ name: p.name, filename: p.filename, size: p.data.length }));
    this.requests.push(record);
    const res = await this.route(record.method, url, headers, req.body ?? null, multipart);
    record.status = res.status;
    return res;
  }

  private async route(method: string, url: URL, headers: Record<string, string>, body: Uint8Array | null, parts: Part[] | null): Promise<MockResponse> {
    const path = url.pathname;
    const seg = path.split('/').filter(Boolean).map((s) => decodeURIComponent(s));

    if (seg[0] === 'data') {
      if (method === 'GET' && seg.length === 3 && seg[2] === 'model.glb') {
        const glb = this.fixtures.get(seg[1])?.glb ?? (this.models.get(seg[1])?.hasExport ? this.models.get(seg[1])!.glb : undefined);
        if (glb) return { status: 200, headers: { 'content-type': 'model/gltf-binary' }, body: glb };
      }
      return error(404, MOCK_MESSAGES.routeNotFound);
    }
    if (seg[0] !== 'api') return error(404, MOCK_MESSAGES.routeNotFound);

    if (method === 'GET' && path === '/api/health') return jsonResponse(200, { ok: true });
    if (method === 'GET' && path === '/api/models') return jsonResponse(200, this.listModels(url.searchParams.get('fixtures') === '1'));
    if (method === 'POST' && path === '/api/open') return this.open(body);
    if (method === 'POST' && path === '/api/upload') return this.upload(headers, parts);
    if (method === 'POST' && path === '/api/meshes') return this.meshes(parts);

    if (seg[1] === 'models' && seg.length >= 3) {
      const id = seg[2];
      if (seg.length === 3 && method === 'GET') return this.getModel(id);
      if (seg.length === 3 && method === 'DELETE') return this.deleteModel(id);
      if (seg.length === 4 && seg[3] === 'status' && method === 'GET') return this.status(id);
      if (seg.length === 4 && seg[3] === 'assembly' && method === 'PUT') return this.putAssembly(id, body);
      if (seg.length === 4 && seg[3] === 'assembly' && method === 'DELETE') return this.deleteAssembly(id);
    }
    return error(404, MOCK_MESSAGES.routeNotFound);
  }

  /** The assembly that applies: the override replaces the input set's file whole. Warnings unprefixed. */
  private chooseAssembly(model: Model, input: unknown, hasOverride: boolean, override: unknown): { assembly: Assembly | null; warnings: string[] } {
    const source = hasOverride ? override : input;
    if (source === undefined || source === null) return { assembly: null, warnings: [] };
    let data: unknown = source;
    if (typeof source === 'string') {
      try {
        data = JSON.parse(source.replace(/^﻿/, ''));
      } catch {
        return { assembly: null, warnings: ['The assembly file is not valid JSON and was ignored.'] };
      }
    }
    const v = validateAssembly(data, model);
    if (v.assembly === null) return { assembly: null, warnings: [`The assembly file was ignored: ${v.errors.join('; ')}`] };
    return { assembly: v.assembly, warnings: v.warnings };
  }

  private serve(model: Model, chosen: { assembly: Assembly | null; warnings: string[] }, extra: string[]): MockResponse {
    const out: Model = {
      ...clone(model),
      assembly: chosen.assembly,
      warnings: [...model.warnings, ...extra, ...chosen.warnings.map((w) => `assembly: ${w}`)],
    };
    return jsonResponse(200, out);
  }

  private startOrFinish(rec: Rec): void {
    if (rec.running && rec.running.pollsLeft <= 0) {
      if (rec.running.error) rec.failure = rec.running.error;
      else {
        rec.hasExport = true;
        rec.failure = null;
      }
      rec.running = null;
    }
  }

  private getModel(id: string): MockResponse {
    const fx = this.fixtures.get(id);
    if (fx) return this.serve(fx.model, this.chooseAssembly(fx.model, fx.model.assembly, fx.hasOverride, fx.override), []);
    const rec = this.models.get(id);
    if (!rec) return error(404, MOCK_MESSAGES.notFound);

    if (rec.sourceMissing !== undefined) {
      const msg = sourceMissingMessage(rec.sourceMissing);
      if (!rec.hasExport) return error(500, msg);
      rec.entry.opened_at = this.now();
      return this.serve(rec.model, this.chooseAssembly(rec.model, rec.inputAssembly, rec.hasOverride, rec.override), [msg]);
    }
    if (rec.running) return jsonResponse(202, { state: 'exporting' });
    if (rec.pending && !rec.failure) {
      rec.running = { pollsLeft: rec.pending.polls ?? this.defaultExportPolls, error: rec.pending.error };
      rec.pending = null;
      rec.exportRuns++;
      if (rec.running.pollsLeft > 0) return jsonResponse(202, { state: 'exporting' });
      this.startOrFinish(rec);
    }
    const extra: string[] = [];
    if (rec.failure) {
      if (!rec.hasExport) return error(500, rec.failure);
      extra.push(exportFailedWarning(rec.failure));
    }
    if (rec.olderExporter) extra.push(OLDER_EXPORTER_WARNING);
    rec.entry.opened_at = this.now();
    return this.serve(rec.model, this.chooseAssembly(rec.model, rec.inputAssembly, rec.hasOverride, rec.override), extra);
  }

  private status(id: string): MockResponse {
    if (this.fixtures.has(id)) return jsonResponse(200, { state: 'ready' });
    const rec = this.models.get(id);
    if (!rec) return error(404, MOCK_MESSAGES.notFound);
    if (rec.running) {
      if (rec.running.pollsLeft > 0) {
        rec.running.pollsLeft--;
        return jsonResponse(200, { state: 'exporting' });
      }
      this.startOrFinish(rec);
    }
    if (rec.failure) return jsonResponse(200, { state: 'error', message: rec.failure });
    if (rec.sourceMissing !== undefined && !rec.hasExport) {
      return jsonResponse(200, { state: 'error', message: sourceMissingMessage(rec.sourceMissing) });
    }
    return jsonResponse(200, { state: 'ready' });
  }

  private open(body: Uint8Array | null): MockResponse {
    let path: unknown;
    try {
      path = (JSON.parse(utf8Decode(body ?? new Uint8Array())) as { path?: unknown }).path;
    } catch {
      return error(400, MOCK_MESSAGES.badJson);
    }
    if (typeof path !== 'string' || !isAbsolutePath(path)) return error(400, MOCK_MESSAGES.pathNotAbsolute);
    let cad: string;
    if (isCadName(path)) cad = path;
    else {
      const key = Object.keys(this.folders).find((f) => f.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() === path.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase());
      if (!key) return error(400, MOCK_MESSAGES.pathNotFound);
      const cads = this.folders[key].filter(isCadName);
      if (cads.length === 0) return error(400, MOCK_MESSAGES.folderNoCad);
      if (cads.length > 1) return error(400, `The folder contains more than one CAD file: ${cads.join(', ')}. Open one of them.`);
      cad = `${key.replace(/[\\/]$/, '')}/${cads[0]}`;
    }
    const { id, title } = linkedModelId(cad);
    const known = this.models.get(id);
    if (known) known.entry.opened_at = this.now();
    else this.addModel({ id, title, kind: 'cad', origin: 'link', export: { polls: this.defaultExportPolls } });
    return jsonResponse(200, { id });
  }

  private async upload(headers: Record<string, string>, parts: Part[] | null): Promise<MockResponse> {
    if (Number(headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES) return error(413, MOCK_MESSAGES.tooLarge);
    const files = (parts ?? []).filter((p) => p.name === 'files' && p.filename !== undefined);
    if (files.reduce((s, f) => s + f.data.length, 0) > MAX_UPLOAD_BYTES) return error(413, MOCK_MESSAGES.tooLarge);
    const records: (FileRecord & { data: Uint8Array })[] = files.map((f) => ({
      name: f.filename!,
      data: f.data,
      ...(needsTextForRole(f.filename!) ? { text: utf8Decode(f.data) } : {}),
    }));
    const set = classifyInputSet(records, { modelOpen: false });
    if (!set.ok) return error(400, set.message);
    if (set.kind !== 'cad') return error(400, MOCK_MESSAGES.meshUpload);
    if (this.uploadDelayMs > 0) await new Promise((r) => setTimeout(r, this.uploadDelayMs));
    const { id, title } = uploadModelId(set.cad.name, set.cad.data);
    const assemblyText = set.assembly ? utf8Decode(set.assembly.data) : null;
    const existing = this.models.get(id);
    if (existing && !existing.olderExporter) {
      if (assemblyText !== null) existing.inputAssembly = assemblyText;
      existing.entry.opened_at = this.now();
      return jsonResponse(200, { id });
    }
    if (this.uploadError) return error(500, this.uploadError);
    this.addModel({ id, title, kind: 'cad', origin: 'upload', inputAssembly: assemblyText ?? existing?.inputAssembly ?? undefined });
    this.models.get(id)!.model.fingerprint = sha256Hex(set.cad.data);
    this.models.get(id)!.exportRuns = (existing?.exportRuns ?? 0) + 1;
    return jsonResponse(200, { id });
  }

  private meshes(parts: Part[] | null): MockResponse {
    const field = (name: string) => parts?.find((p) => p.name === name);
    const modelPart = field('model');
    const glbPart = field('glb');
    if (!modelPart || !glbPart) return error(400, 'Invalid mesh model: the fields "model" and "glb" are required.');
    let model: Model;
    try {
      model = JSON.parse(utf8Decode(modelPart.data)) as Model;
    } catch {
      return error(400, 'Invalid mesh model: model is not valid JSON.');
    }
    const schema = checkModelSchema(model);
    if (schema.length) return error(400, `Invalid mesh model: ${schema[0]}`);
    if (model.assembly !== null) return error(400, 'Invalid mesh model: assembly must be null.');
    if (model.kind !== 'mesh') return error(400, 'Invalid mesh model: kind must be "mesh".');
    const glb = glbPart.data;
    const problems = validateModelFiles(model, glb);
    if (problems.length) return error(400, `Invalid mesh model: ${problems[0]}`);
    if (model.fingerprint !== sha256Hex(glb)) return error(400, 'Invalid mesh model: the fingerprint is not the SHA-256 of the GLB.');
    if (model.id !== meshModelId(model.title, glb)) return error(400, 'Invalid mesh model: the id does not match the title and the GLB.');
    const assemblyPart = field('assembly');
    const existing = this.models.get(model.id);
    if (existing) {
      if (assemblyPart) existing.inputAssembly = utf8Decode(assemblyPart.data);
      existing.entry.opened_at = this.now();
    } else {
      this.addModel({
        id: model.id,
        title: model.title,
        kind: 'mesh',
        origin: 'mesh',
        model,
        glb,
        inputAssembly: assemblyPart ? utf8Decode(assemblyPart.data) : undefined,
      });
    }
    return jsonResponse(200, { id: model.id });
  }

  private putAssembly(id: string, body: Uint8Array | null): MockResponse {
    const target = this.fixtures.get(id) ?? this.models.get(id);
    if (!target) return error(404, MOCK_MESSAGES.notFound);
    const rec = this.models.get(id);
    if (rec && !this.fixtures.has(id) && !rec.hasExport) return error(400, MOCK_MESSAGES.notExported);
    let data: unknown;
    try {
      data = JSON.parse(utf8Decode(body ?? new Uint8Array()));
    } catch {
      return error(400, MOCK_MESSAGES.badJson);
    }
    const v = validateAssembly(data, target.model);
    if (v.assembly === null) return error(400, v.errors.join('\n'));
    target.override = data;
    target.hasOverride = true;
    return jsonResponse(200, { assembly: v.assembly, warnings: v.warnings });
  }

  private deleteAssembly(id: string): MockResponse {
    const fx = this.fixtures.get(id);
    const rec = this.models.get(id);
    if (!fx && !rec) return error(404, MOCK_MESSAGES.notFound);
    if (fx) {
      fx.override = undefined;
      fx.hasOverride = false;
      return jsonResponse(200, this.chooseAssembly(fx.model, fx.model.assembly, false, undefined));
    }
    rec!.override = undefined;
    rec!.hasOverride = false;
    return jsonResponse(200, this.chooseAssembly(rec!.model, rec!.inputAssembly, false, undefined));
  }

  private deleteModel(id: string): MockResponse {
    if (this.fixtures.has(id)) return error(400, MOCK_MESSAGES.fixtureDelete);
    if (!this.models.delete(id)) return error(404, MOCK_MESSAGES.notFound);
    return { status: 204, headers: {}, body: null };
  }
}

