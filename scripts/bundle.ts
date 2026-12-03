// npm run bundle -- --models <id,id,...> --out <dir> [--title <text>] [--server <url>]
//
// Writes a static, read-only copy of the viewer with the chosen models (contracts sections 10 and 11).
// The models come from a running server over its HTTP API (contracts section 9) and nothing else; the
// app is the existing build in web/dist, copied unchanged except for one script tag that switches it to
// static mode. The result must not reveal local paths or the user's name: every text file is scanned
// after writing, and the command fails (and removes what it wrote) when anything is found.
//
// `--dist <dir>` uses another built app instead of web/dist (for tests of the leak scan).

import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256Hex } from '../shared/hash';
import type { Model, ModelListEntry } from '../shared/types';
import { REPO_ROOT, isMainModule, loadConfig } from './lib/node';

/** A drive-letter path such as `C:\x`, `C:/x` or `file:///C:/x`, but not `https://`. */
export const DRIVE_PATH_PATTERN = /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])/;
/** A `Users` folder as a path segment: `/Users/...`, `\Users\...`. */
export const USERS_SEGMENT_PATTERN = /[\\/]Users[\\/]/;

const POLL_INTERVAL_MS = 500;
const SERVER_START_TIMEOUT_MS = 60_000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class BundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BundleError';
  }
}

// --- Sanitising and the leak scan --------------------------------------------------------------

/** The bundled form of a served model: no warnings (they can name files), fingerprint = SHA-256 of the GLB. */
export function sanitiseModel(model: Model, glb: Uint8Array): Model {
  return { ...model, warnings: [], fingerprint: sha256Hex(glb) };
}

export type LeakKind = 'drive path' | 'Users folder' | 'user name';

export interface LeakFinding {
  /** Path relative to the scanned folder, with `/` separators. */
  file: string;
  line: number;
  kind: LeakKind;
}

/** Replaces absolute paths in a message (fs errors, a server's output) with their last segment. */
export function scrubPaths(text: string): string {
  return text
    .replace(/(?:file:\/\/\/)?(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s'"`<>|]*/g, (p) => `…${p.split(/[\\/]/).pop() ?? ''}`)
    .replace(/(?<![A-Za-z0-9.])\/(?:Users|home)\/[^\s'"`<>|]*/g, (p) => `…${p.split('/').pop() ?? ''}`);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** User names worth searching for: the account name and the environment's, at least two characters. */
export function currentUserNames(): string[] {
  const names = new Set<string>();
  const add = (n: string | undefined) => {
    const t = n?.trim();
    if (t && t.length >= 2) names.add(t);
  };
  try {
    add(userInfo().username);
  } catch {
    // No user database entry: the environment still names the user.
  }
  add(process.env.USERNAME);
  add(process.env.USER);
  return [...names];
}

/** Finds leaks in one text. A finding names the kind and line, never the matched text. */
export function scanText(text: string, userNames: readonly string[]): { line: number; kind: LeakKind }[] {
  const nameRes = userNames.map((n) => new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(n)}(?![A-Za-z0-9_])`, 'i'));
  const found: { line: number; kind: LeakKind }[] = [];
  text.split('\n').forEach((lineText, i) => {
    if (DRIVE_PATH_PATTERN.test(lineText)) found.push({ line: i + 1, kind: 'drive path' });
    if (USERS_SEGMENT_PATTERN.test(lineText)) found.push({ line: i + 1, kind: 'Users folder' });
    if (nameRes.some((re) => re.test(lineText))) found.push({ line: i + 1, kind: 'user name' });
  });
  return found;
}

/** A file is text unless its first 64 kB hold a NUL byte (GLB, PNG and other binaries do). */
function isTextFile(bytes: Uint8Array): boolean {
  return !bytes.subarray(0, 65536).includes(0);
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** Scans every text file under `dir`. */
export function scanForLeaks(dir: string, userNames: readonly string[] = currentUserNames()): LeakFinding[] {
  const findings: LeakFinding[] = [];
  for (const file of listFiles(dir)) {
    const bytes = readFileSync(file);
    if (!isTextFile(bytes)) continue;
    const rel = relative(dir, file).replace(/\\/g, '/');
    for (const f of scanText(bytes.toString('utf8'), userNames)) findings.push({ file: rel, ...f });
  }
  return findings;
}

export function describeFindings(findings: readonly LeakFinding[], max = 20): string {
  const lines = findings.slice(0, max).map((f) => `  ${f.file}, line ${f.line}: ${f.kind}`);
  if (findings.length > max) lines.push(`  ... and ${findings.length - max} more`);
  return lines.join('\n');
}

// --- index.html ---------------------------------------------------------------------------------

export const STATIC_DATA_SCRIPT = '<script>window.__PV_DATA__={mode:"static",base:"./data/"}</script>';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Inserts the static data script before the app's first script, and sets the page title. */
export function prepareIndexHtml(html: string, title?: string): string {
  const at = html.search(/<script\b/i);
  if (at < 0) throw new BundleError('The built index.html has no script tag. Run npm run build and try again.');
  let out = `${html.slice(0, at)}${STATIC_DATA_SCRIPT}\n    ${html.slice(at)}`;
  if (title !== undefined && title.trim() !== '') {
    const t = `<title>${escapeHtml(title.trim())}</title>`;
    out = /<title>[\s\S]*?<\/title>/i.test(out) ? out.replace(/<title>[\s\S]*?<\/title>/i, () => t) : out.replace(/<\/head>/i, () => `  ${t}\n  </head>`);
  }
  return out;
}

// --- Talking to the server ----------------------------------------------------------------------

async function request(url: string, init: { timeoutMs?: number } = {}): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(init.timeoutMs ?? 600_000) });
  } catch {
    throw new BundleError(`The server at ${new URL(url).origin} did not answer. Check that it is running, or leave out --server to start one.`);
  }
}

async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error) return body.error;
  } catch {
    // not JSON
  }
  return `HTTP ${res.status}`;
}

export async function isHealthy(server: string): Promise<boolean> {
  try {
    const res = await fetch(new URL('/api/health', server), { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: unknown };
    return body.ok === true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The loading protocol of contracts section 9: GET; on 202 poll the status, then GET again. */
async function fetchModel(server: string, id: string): Promise<Model> {
  const modelUrl = new URL(`/api/models/${encodeURIComponent(id)}`, server).toString();
  for (;;) {
    const res = await request(modelUrl);
    if (res.status === 200) return (await res.json()) as Model;
    if (res.status === 404) throw new BundleError(`The server has no model "${id}". Open it in the viewer first, or check the id.`);
    if (res.status !== 202) throw new BundleError(`The model "${id}" could not be loaded: ${await errorText(res)}`);
    for (;;) {
      await sleep(POLL_INTERVAL_MS);
      const st = await request(`${modelUrl}/status`);
      if (!st.ok) throw new BundleError(`The model "${id}" could not be loaded: ${await errorText(st)}`);
      const body = (await st.json()) as { state?: string };
      if (body.state !== 'exporting') break;
    }
  }
}

async function fetchGlb(server: string, model: Model): Promise<Uint8Array> {
  const url = new URL(`/data/${encodeURIComponent(model.id)}/model.glb?v=${encodeURIComponent(model.fingerprint)}`, server).toString();
  const res = await request(url);
  if (!res.ok) throw new BundleError(`The geometry of "${model.id}" could not be loaded: ${await errorText(res)}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchList(server: string): Promise<ModelListEntry[]> {
  const res = await request(new URL('/api/models?fixtures=1', server).toString());
  if (!res.ok) throw new BundleError(`The list of models could not be loaded: ${await errorText(res)}`);
  const list = (await res.json()) as unknown;
  return Array.isArray(list) ? (list as ModelListEntry[]) : [];
}

interface StartedServer {
  stop(): Promise<void>;
}

/** Starts the viewer server on the port of `server` and waits until it answers. */
async function startServer(server: string, log: (line: string) => void): Promise<StartedServer> {
  const url = new URL(server);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new BundleError(`Nothing answers at ${url.origin}, and a server can only be started on this computer. Start it there, or leave out --server.`);
  }
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  log(`No server answered at ${url.origin}; starting one for the bundle.`);
  // One node process (no tsx wrapper process), so stopping it leaves nothing behind.
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: port },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-2000);
  });
  let exited = false;
  const exitPromise = new Promise<void>((r) => child.once('exit', () => ((exited = true), r())));
  const stop = async () => {
    if (!exited) {
      child.kill();
      await Promise.race([exitPromise, sleep(5000)]);
    }
  };
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) throw new BundleError(`The server stopped while starting.${stderr ? ` Its last output:\n${scrubPaths(stderr.trim().split('\n').slice(-5).join('\n'))}` : ''}`);
    if (await isHealthy(server)) return { stop };
    await sleep(250);
  }
  await stop();
  throw new BundleError(`The server did not start within ${SERVER_START_TIMEOUT_MS / 1000} s.`);
}

// --- The bundle ---------------------------------------------------------------------------------

export interface BundleOptions {
  models: string[];
  /** Output folder; must be empty or not exist. */
  out: string;
  title?: string;
  /** Server origin; default http://127.0.0.1:<configured port>. */
  server?: string;
  /** Built app to copy; default web/dist (built first when missing). */
  dist?: string;
  /** User names the leak scan looks for; default the current user's. */
  userNames?: string[];
  log?(line: string): void;
}

export interface BundleSummary {
  outName: string;
  models: { id: string; title: string; bytes: number }[];
  files: number;
  totalBytes: number;
  startedServer: boolean;
  builtApp: boolean;
}

function folderSize(dir: string): { files: number; bytes: number } {
  const files = listFiles(dir);
  return { files: files.length, bytes: files.reduce((s, f) => s + statSync(f).size, 0) };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Refuses an output folder that exists and is not empty (or is a file). */
export function checkOutputFolder(out: string): void {
  if (!existsSync(out)) return;
  if (!statSync(out).isDirectory()) throw new BundleError(`The output "${basename(out)}" is a file. Choose an empty or new folder.`);
  if (readdirSync(out).length > 0) {
    throw new BundleError(`The output folder "${basename(out)}" is not empty. Choose an empty or new folder; nothing was written.`);
  }
}

export async function bundle(opts: BundleOptions): Promise<BundleSummary> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const ids = [...new Set(opts.models.map((m) => m.trim()).filter(Boolean))];
  if (ids.length === 0) throw new BundleError('Name at least one model: --models <id,id,...>.');
  const bad = ids.find((id) => !ID_PATTERN.test(id));
  if (bad !== undefined) throw new BundleError(`"${bad}" is not a model id. Ids are like "desk-vise-9f8e7d6c".`);
  const out = resolve(opts.out);
  checkOutputFolder(out);

  const dist = resolve(opts.dist ?? join(REPO_ROOT, 'web', 'dist'));
  let builtApp = false;
  if (!existsSync(join(dist, 'index.html'))) {
    if (opts.dist) throw new BundleError('The given app folder has no index.html.');
    log('The app is not built yet; running npm run build first.');
    const r = spawnSync('npm run build', { cwd: REPO_ROOT, shell: true, stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.status !== 0 || !existsSync(join(dist, 'index.html'))) throw new BundleError('npm run build failed; see its output above.');
    builtApp = true;
  }

  const server = (opts.server ?? `http://127.0.0.1:${loadConfig().port}`).replace(/\/+$/, '');
  let started: StartedServer | null = null;
  if (!(await isHealthy(server))) started = await startServer(server, log);

  try {
    const fetched: { model: Model; glb: Uint8Array }[] = [];
    for (const id of ids) {
      const model = await fetchModel(server, id);
      const glb = await fetchGlb(server, model);
      fetched.push({ model: sanitiseModel(model, glb), glb });
    }
    // After the GETs, which update opened_at.
    const listed = new Map((await fetchList(server)).map((e) => [e.id, e]));
    const index: ModelListEntry[] = fetched.map(({ model }) => {
      const e = listed.get(model.id);
      return { id: model.id, title: model.title, kind: model.kind, origin: e?.origin ?? 'fixture', opened_at: e?.opened_at ?? null };
    });

    const created = !existsSync(out);
    try {
      mkdirSync(out, { recursive: true });
      cpSync(dist, out, { recursive: true });
      const indexHtml = join(out, 'index.html');
      writeFileSync(indexHtml, prepareIndexHtml(readFileSync(indexHtml, 'utf8'), opts.title));
      const data = join(out, 'data');
      mkdirSync(data, { recursive: true });
      writeFileSync(join(data, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
      for (const { model, glb } of fetched) {
        mkdirSync(join(data, model.id), { recursive: true });
        writeFileSync(join(data, model.id, 'model.json'), JSON.stringify(model));
        writeFileSync(join(data, model.id, 'model.glb'), glb);
      }
      const findings = scanForLeaks(out, opts.userNames ?? currentUserNames());
      if (findings.length > 0) {
        throw new BundleError(
          `The bundle would reveal local paths or the user name, so it was removed. Found in:\n${describeFindings(findings)}`,
        );
      }
    } catch (e) {
      removeOutput(out, created);
      throw e;
    }

    const size = folderSize(out);
    return {
      outName: basename(out),
      models: fetched.map(({ model, glb }) => ({ id: model.id, title: model.title, bytes: glb.length })),
      files: size.files,
      totalBytes: size.bytes,
      startedServer: started !== null,
      builtApp,
    };
  } finally {
    await started?.stop();
  }
}

/** Removes what the bundle wrote: the folder when the command created it, else its contents. */
function removeOutput(out: string, created: boolean): void {
  if (!existsSync(out)) return;
  if (created) rmSync(out, { recursive: true, force: true });
  else for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true });
}

export function formatSummary(s: BundleSummary): string {
  const lines = [`Bundled ${s.models.length} model${s.models.length === 1 ? '' : 's'} into the folder "${s.outName}":`];
  for (const m of s.models) lines.push(`  ${m.title} (${m.id}), geometry ${formatBytes(m.bytes)}`);
  lines.push(`Total size ${formatBytes(s.totalBytes)} in ${s.files} files. The leak scan found no local paths or user names.`);
  lines.push('Serve the folder with any static file server, from its root or from a subfolder.');
  return lines.join('\n');
}

const USAGE = 'Usage: npm run bundle -- --models <id,id,...> --out <dir> [--title <text>] [--server <url>]';

async function main(): Promise<number> {
  let values: { models?: string; out?: string; title?: string; server?: string; dist?: string; help?: boolean };
  try {
    ({ values } = parseArgs({
      options: {
        models: { type: 'string' },
        out: { type: 'string' },
        title: { type: 'string' },
        server: { type: 'string' },
        dist: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    console.error(`${e instanceof Error ? e.message : String(e)}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!values.models || !values.out) {
    console.error(USAGE);
    return 2;
  }
  // npm runs scripts from the package root; relative paths mean the folder the command was typed in.
  const cwd = process.env.INIT_CWD || process.cwd();
  try {
    const summary = await bundle({
      models: values.models.split(','),
      out: resolve(cwd, values.out),
      title: values.title,
      server: values.server,
      dist: values.dist ? resolve(cwd, values.dist) : undefined,
    });
    console.log(formatSummary(summary));
    return 0;
  } catch (e) {
    console.error(e instanceof BundleError ? e.message : `The bundle failed: ${scrubPaths(e instanceof Error ? e.message : String(e))}`);
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = await main();
}
