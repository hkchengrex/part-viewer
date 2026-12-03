import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import type { PlaywrightTestConfig } from '@playwright/test';
import { belowRootPattern } from './scripts/lib/belowRoot';

// Projects (contracts section 11):
//   static  page opened with ?data=static on the fixtures (read-only); untagged tests
//   mock    api mode, every /api and /data request answered by web/e2e/support/mockApi.ts; tests tagged @mock
//   server  the built app on the real server (api mode); tests tagged @server, plus every test of the
//           conformance suite (web/e2e/conformance.spec.ts) that is not tagged @mock
// Ports come from the environment so agents can run side by side (contracts section 2).
// In a static test, navigate relative to the base URL to keep its query: page.goto('#/m/fixture-two-boxes').

const root = fileURLToPath(new URL('.', import.meta.url));

const vitePort = Number(process.env.VITE_PORT || 5173);
const serverPort = Number(process.env.PORT || 5180);
const viteURL = `http://127.0.0.1:${vitePort}/`;
const serverURL = `http://127.0.0.1:${serverPort}/`;

/** Project names requested on the command line; empty means all. */
function requestedProjects(argv: string[]): string[] {
  const names: string[] = [];
  argv.forEach((arg, i) => {
    if (arg.startsWith('--project=')) names.push(arg.slice('--project='.length));
    else if (arg === '--project' && argv[i + 1]) names.push(argv[i + 1]);
  });
  return names;
}

const requested = requestedProjects(process.argv);
const wants = (name: string) => requested.length === 0 || requested.includes(name);

const webServer: NonNullable<PlaywrightTestConfig['webServer']> = [];
if (wants('static') || wants('mock')) {
  webServer.push({
    command: `npx vite --port ${vitePort} --strictPort`,
    url: viteURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  });
}
if (wants('server')) {
  webServer.push({
    command: 'npm run build && npm start',
    url: `${serverURL}api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(serverPort),
      PART_VIEWER_DATA_DIR: process.env.PART_VIEWER_DATA_DIR || 'test-results/e2e-server/data',
      PART_VIEWER_OVERRIDES_DIR: process.env.PART_VIEWER_OVERRIDES_DIR || 'test-results/e2e-server/overrides',
    },
  });
}

export default defineConfig({
  testDir: 'web/e2e',
  testMatch: '**/*.spec.ts',
  // Matched against absolute paths: only folders below this config's own folder, so that a checkout
  // inside `.../.worktrees/<agent>/` still finds its specs (a `**/.worktrees/**` glob ignored them all).
  testIgnore: [belowRootPattern(root, ['.worktrees', 'node_modules'])],
  outputDir: 'test-results/playwright',
  fullyParallel: false,
  workers: 2,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'static', grepInvert: /@mock|@server/, use: { baseURL: `${viteURL}?data=static` } },
    { name: 'mock', grep: /@mock/, use: { baseURL: viteURL } },
    // grep is matched against "<project> <file> <describe> <title> <tags>", so the file name selects the suite.
    // Builds the files the server tests open (web/e2e/support/built.ts).
    { name: 'server-setup', testMatch: '**/server.setup.ts' },
    { name: 'server', dependencies: ['server-setup'], grep: [/@server/, /conformance\.spec\.ts/], grepInvert: /@mock/, use: { baseURL: serverURL } },
  ],
  webServer,
});
