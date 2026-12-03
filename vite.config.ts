import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const fixturesDir = resolve(root, 'fixtures');
const serverPort = Number(process.env.PORT || readConfigPort() || 5180);
const vitePort = Number(process.env.VITE_PORT || 5173);

function readConfigPort(): number | undefined {
  try {
    const text = readFileSync(resolve(root, 'part_viewer.config.json'), 'utf8');
    const port = (JSON.parse(text.replace(/^﻿/, '')) as { port?: unknown }).port;
    return typeof port === 'number' ? port : undefined;
  } catch {
    return undefined;
  }
}

const MIME: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
};

/** Serves the committed fixtures at /fixtures/ in the dev server (static data mode for tests). */
function serveFixtures(): Plugin {
  return {
    name: 'part-viewer-fixtures',
    configureServer(server) {
      server.middlewares.use('/fixtures', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const pathname = decodeURIComponent((req.url ?? '/').split('?')[0]);
        const file = resolve(fixturesDir, `.${pathname}`);
        if (!file.startsWith(fixturesDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Not found');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  root: resolve(root, 'web'),
  base: './',
  plugins: [react(), serveFixtures()],
  resolve: {
    alias: { '@shared': resolve(root, 'shared') },
  },
  build: {
    outDir: resolve(root, 'web/dist'),
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: vitePort,
    strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${serverPort}`,
      '/data': `http://127.0.0.1:${serverPort}`,
    },
    watch: {
      // Only these folders below the root: chokidar matches globs against absolute paths, so
      // `**/.worktrees/**` ignored every file of a checkout inside `.worktrees`.
      ignored: (path: string) => {
        const rel = relative(root, path);
        return !rel.startsWith('..') && !isAbsolute(rel) && /^(?:\.worktrees|data|overrides|test-results)(?:[\\/]|$)/.test(rel);
      },
    },
  },
});
