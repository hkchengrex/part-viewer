// `npm run open -- <path> [--no-browser]` (contracts section 11): opens a CAD file, or a folder holding
// exactly one, by path. Builds the app if it was never built (also when a server already runs: it
// serves the build as soon as it exists), starts the server if none answers, registers the model and
// prints its URL as the last line.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, isMainModule, loadConfig } from './lib/node';

export interface OpenArgs {
  path: string | null;
  browser: boolean;
}

export function parseOpenArgs(argv: string[]): OpenArgs {
  let path: string | null = null;
  let browser = true;
  for (const a of argv) {
    if (a === '--no-browser') browser = false;
    else if (path === null && !a.startsWith('--')) path = a;
  }
  return { path, browser };
}

/** Resolves the path against the folder the user ran npm from (INIT_CWD), not the package folder. */
export function resolveUserPath(p: string, env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.INIT_CWD || process.cwd(), p).replace(/\\/g, '/');
}

async function healthy(base: string): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

function tsxLoader(): string {
  const local = `${REPO_ROOT}/node_modules/tsx/dist/loader.mjs`;
  if (existsSync(local)) return pathToFileURL(local).href;
  return import.meta.resolve('tsx');
}

function buildApp(): void {
  console.log('The web app was never built; building it first (npm run build).');
  const r = spawnSync(process.execPath, [`${REPO_ROOT}/node_modules/vite/bin/vite.js`, 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('The build failed. Run npm run build to see why.');
}

function startServer(): void {
  console.log('Starting the part viewer server.');
  const child = spawn(process.execPath, ['--import', tsxLoader(), `${REPO_ROOT}/server/index.ts`], {
    cwd: REPO_ROOT,
    env: process.env,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
}

function openBrowser(url: string): void {
  const opts = { detached: true, stdio: 'ignore' as const };
  if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '""', `"${url}"`], { ...opts, windowsVerbatimArguments: true, windowsHide: true }).unref();
  else if (process.platform === 'darwin') spawn('open', [url], opts).unref();
  else spawn('xdg-open', [url], opts).unref();
}

/** What `runOpen` does to the machine; replaceable in tests. */
export interface OpenDeps {
  /** The built app's entry page. */
  distIndex: string;
  buildApp: () => void;
  startServer: () => void;
  openBrowser: (url: string) => void;
}

const DEFAULT_DEPS: OpenDeps = { distIndex: `${REPO_ROOT}/web/dist/index.html`, buildApp, startServer, openBrowser };

export async function runOpen(argv: string[], env: NodeJS.ProcessEnv = process.env, deps: Partial<OpenDeps> = {}): Promise<number> {
  const d: OpenDeps = { ...DEFAULT_DEPS, ...deps };
  const args = parseOpenArgs(argv);
  if (!args.path) {
    console.error('Usage: npm run open -- <CAD file or folder> [--no-browser]');
    return 2;
  }
  const config = loadConfig(env);
  const base = `http://127.0.0.1:${config.port}`;

  // Before anything else: a running server (npm start, npm run dev) without a build would otherwise
  // hand out a URL that answers "not built".
  if (!existsSync(d.distIndex)) d.buildApp();
  if (!(await healthy(base))) {
    d.startServer();
    const deadline = Date.now() + 60_000;
    while (!(await healthy(base))) {
      if (Date.now() > deadline) {
        console.error(`The server did not start on port ${config.port}. Run npm start to see why.`);
        return 1;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  let res: Response;
  try {
    res = await fetch(`${base}/api/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: resolveUserPath(args.path, env) }),
    });
  } catch {
    console.error('The server could not be reached. Check that it is running, then try again.');
    return 1;
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !body.id) {
    console.error(body.error ?? `The server answered HTTP ${res.status}.`);
    return 1;
  }
  const url = `${base}/#/m/${body.id}`;
  if (args.browser) d.openBrowser(url);
  console.log(url);
  return 0;
}

if (isMainModule(import.meta.url)) {
  runOpen(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    },
  );
}
