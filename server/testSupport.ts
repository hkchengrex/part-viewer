// Helpers for the server tests: temporary data folders, a server wired to the fake exporter, a
// recorder that keeps every response of a test session to check that none contains a local path,
// and a fetch adapter so the typed API client can talk to `inject`.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { resolveConfig } from '../shared/config';
import type { PartViewerConfig } from '../shared/config';
import { REPO_ROOT, makeTempDir } from '../scripts/lib/node';
import { FAKE_EXPORTER_ENV, fakeExporterCommandLine } from '../scripts/fake-exporter';
import { buildServer } from './index';
import type { ServerOptions } from './index';

export interface TestDirs {
  root: string;
  dataDir: string;
  overridesDir: string;
  /** Where tests put CAD files to open by path. */
  projects: string;
  /** The fake exporter appends one line per run here. */
  countFile: string;
}

export function makeTestDirs(prefix: string): TestDirs {
  const root = makeTempDir(prefix);
  const dirs = {
    root,
    dataDir: `${root}/data`,
    overridesDir: `${root}/overrides`,
    projects: `${root}/projects`,
    countFile: `${root}/exporter-runs.txt`,
  };
  mkdirSync(dirs.projects, { recursive: true });
  return dirs;
}

export function testConfig(dirs: TestDirs, exporter: string = fakeExporterCommandLine()): PartViewerConfig {
  return resolveConfig({
    root: REPO_ROOT,
    env: { PART_VIEWER_DATA_DIR: dirs.dataDir, PART_VIEWER_OVERRIDES_DIR: dirs.overridesDir, PART_VIEWER_EXPORTER: exporter },
  });
}

/** A fake-exporter environment for the next exporter runs (the server passes process.env on). */
export function setFakeExporter(dirs: TestDirs, opts: { delayMs?: number; fail?: string | null } = {}): void {
  process.env[FAKE_EXPORTER_ENV.countFile] = dirs.countFile;
  process.env[FAKE_EXPORTER_ENV.delayMs] = String(opts.delayMs ?? 0);
  if (opts.fail) process.env[FAKE_EXPORTER_ENV.fail] = opts.fail;
  else delete process.env[FAKE_EXPORTER_ENV.fail];
}

export function exporterRuns(dirs: TestDirs): number {
  if (!existsSync(dirs.countFile)) return 0;
  return readFileSync(dirs.countFile, 'utf8').split('\n').filter(Boolean).length;
}

export async function startTestServer(dirs: TestDirs, extra: Partial<ServerOptions> = {}): Promise<FastifyInstance> {
  const webDist = `${dirs.root}/dist`;
  if (!existsSync(`${webDist}/index.html`)) {
    mkdirSync(`${webDist}/assets`, { recursive: true });
    writeFileSync(`${webDist}/index.html`, '<!doctype html><title>Part viewer</title>');
    writeFileSync(`${webDist}/assets/app.js`, 'console.log(1)');
  }
  return buildServer({ config: testConfig(dirs), webDist, ...extra });
}

/** Writes a stand-in CAD file (the fake exporter never reads it). */
export function writeCad(dirs: TestDirs, relPath: string, content = 'cad'): string {
  const path = `${dirs.projects}/${relPath}`;
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  writeFileSync(path, content);
  return path;
}

export function changeFile(path: string, extra = ' changed'): void {
  appendFileSync(path, extra);
}

/** Every file below a folder, with `/` separators. */
export function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

export async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 15000, stepMs = 50): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Patterns that must never appear in a response: drive and UNC paths, the user and temp folders. */
export function pathLeaks(text: string, extra: readonly string[] = []): string[] {
  const hits: string[] = [];
  const drive = /(?<![A-Za-z0-9])[A-Za-z]:(\\\\|\\|\/)/.exec(text);
  if (drive) hits.push(`drive path near "${text.slice(Math.max(0, drive.index - 20), drive.index + 40)}"`);
  if (/\\\\\\\\[A-Za-z0-9]/.test(text)) hits.push('UNC path');
  const lower = text.toLowerCase().replace(/\\\\/g, '/').replace(/\\/g, '/');
  for (const p of [homedir(), REPO_ROOT, ...extra]) {
    const norm = p.toLowerCase().replace(/\\/g, '/');
    if (norm && lower.includes(norm)) hits.push(`contains ${norm}`);
  }
  if (/\/users\/[^/"]+/i.test(lower)) hits.push('user folder');
  return hits;
}

/** Wraps `inject` and keeps every textual response, to check the session for path leaks. */
export class ResponseRecorder {
  readonly responses: { url: string; status: number; body: string }[] = [];

  async inject(app: FastifyInstance, opts: InjectOptions | string) {
    const res = await app.inject(opts);
    const type = String(res.headers['content-type'] ?? '');
    const url = typeof opts === 'string' ? opts : String(opts.url ?? '');
    this.responses.push({ url, status: res.statusCode, body: /gltf-binary/.test(type) ? '' : res.body });
    return res;
  }

  /** One line per response that leaks a path; empty when the session is clean. */
  leaks(extra: readonly string[] = []): string[] {
    const out: string[] = [];
    for (const r of this.responses) {
      for (const hit of pathLeaks(r.body, extra)) out.push(`${r.status} ${r.url}: ${hit}`);
    }
    return out;
  }

  /** A fetch function that answers through `inject`, for createApiClient. */
  fetchFor(app: FastifyInstance) {
    return async (input: string, init?: RequestInit): Promise<Response> => {
      const req = new Request(`http://127.0.0.1${input}`, init);
      const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        headers[k] = v;
      });
      const res = await this.inject(app, { method: req.method as InjectOptions['method'], url: input, headers, payload: body });
      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) resHeaders.set(k, String(v));
      const nullBody = res.statusCode === 204 || res.statusCode === 304;
      return new Response(nullBody ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers: resHeaders });
    };
  }
}
