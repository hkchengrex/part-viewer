// `npm run open` against a running test server.

import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { makeTestDirs, setFakeExporter, startTestServer, writeCad } from '../server/testSupport';
import { REPO_ROOT } from './lib/node';
import { parseOpenArgs, resolveUserPath, runOpen as runOpenInProcess } from './open';

const dirs = makeTestDirs('open-script');
setFakeExporter(dirs);
const app = await startTestServer(dirs);
await app.listen({ host: '127.0.0.1', port: 0 });
const port = (app.server.address() as AddressInfo).port;
afterAll(() => app.close());

/** The real entry point in its own process. Only for calls that end before the build check. */
function runScript(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const loader = pathToFileURL(`${REPO_ROOT}/node_modules/tsx/dist/loader.mjs`).href;
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', loader, `${REPO_ROOT}/scripts/open.ts`, ...args],
      { cwd: REPO_ROOT, env: { ...process.env, PORT: String(port) }, timeout: 60_000 },
      (err, stdout, stderr) => resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
  });
}

/**
 * The command in this process, with the build, the server start and the browser replaced: a test
 * must not depend on whether this checkout was ever built, nor build it.
 */
async function runOpen(args: string[], initCwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  try {
    const code = await runOpenInProcess(
      args,
      { ...process.env, PORT: String(port), INIT_CWD: initCwd },
      {
        distIndex: `${dirs.root}/dist/index.html`,
        buildApp: () => void err.push('unexpected build'),
        startServer: () => void err.push('unexpected server start'),
        openBrowser: () => void err.push('unexpected browser'),
      },
    );
    return { code, stdout: out.join('\n'), stderr: err.join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

describe('npm run open', () => {
  it('parses its arguments', () => {
    expect(parseOpenArgs(['a.FCStd', '--no-browser'])).toEqual({ path: 'a.FCStd', browser: false });
    expect(parseOpenArgs(['--no-browser'])).toEqual({ path: null, browser: false });
    expect(resolveUserPath('x/y.FCStd', { INIT_CWD: 'C:/somewhere' })).toBe('C:/somewhere/x/y.FCStd');
    expect(resolveUserPath('D:/abs/y.FCStd', { INIT_CWD: 'C:/somewhere' })).toBe('D:/abs/y.FCStd');
  });

  it('resolves a relative path against INIT_CWD and prints the URL as the last line', async () => {
    writeCad(dirs, 'proj/Relative_part.FCStd');
    const r = await runOpen(['Relative_part.FCStd', '--no-browser'], `${dirs.projects}/proj`);
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
    const lines = r.stdout.trim().split(/\r?\n/);
    const last = lines[lines.length - 1];
    expect(last).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/#/m/relative-part-[0-9a-f]{8}$`));
    const id = last.split('/#/m/')[1];
    expect((await app.inject({ url: '/api/models' })).json().map((e: { id: string }) => e.id)).toContain(id);
  });

  it('opens a folder given by absolute path', async () => {
    writeCad(dirs, 'folder/Only.step');
    const r = await runOpen([`${dirs.projects}/folder`, '--no-browser'], REPO_ROOT);
    expect(r.code).toBe(0);
    expect(r.stdout.trim().split(/\r?\n/).pop()).toMatch(/\/#\/m\/only-[0-9a-f]{8}$/);
  });

  it('exits non-zero with the server message for a bad path', async () => {
    const r = await runOpen(['does/not/exist.FCStd', '--no-browser'], dirs.projects);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain('No CAD file or folder was found at that path');
    expect(r.stdout).not.toContain('/#/m/');
  });

  it('prints its usage and exits with 2 when no path is given', async () => {
    const r = await runScript(['--no-browser']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Usage: npm run open');
    expect(r.stdout).toBe('');
  });

  it('builds the app when it was never built, even when a server already answers', async () => {
    const cad = writeCad(dirs, 'build/Needs_build.FCStd');
    const calls: string[] = [];
    const deps = {
      distIndex: `${dirs.root}/no-dist/index.html`,
      buildApp: () => calls.push('build'),
      startServer: () => calls.push('start'),
      openBrowser: () => calls.push('browser'),
    };
    const env = { ...process.env, PORT: String(port), INIT_CWD: dirs.projects };
    expect(await runOpenInProcess([cad, '--no-browser'], env, deps)).toBe(0);
    expect(calls).toEqual(['build']);

    calls.length = 0;
    expect(await runOpenInProcess([cad, '--no-browser'], env, { ...deps, distIndex: `${dirs.root}/dist/index.html` })).toBe(0);
    expect(calls).toEqual([]);
  });
});
