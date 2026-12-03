// tsx scripts/serve-static.ts <dir> [--port N] [--prefix /sub/]
//
// A minimal static file server for trying a bundle (scripts/bundle.ts) the way a web host serves it,
// optionally under a path prefix. Read-only, bound to 127.0.0.1, for testing only.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainModule } from './lib/node';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** `/sub/` from `sub`, `/sub`, `/sub/`; `/` for an empty prefix. */
export function normalisePrefix(prefix: string | undefined): string {
  const parts = (prefix ?? '').split('/').filter(Boolean);
  return parts.length ? `/${parts.join('/')}/` : '/';
}

export interface StaticServer {
  /** The site's address, ending with the prefix. */
  url: string;
  port: number;
  close(): Promise<void>;
}

export async function startStaticServer(dir: string, opts: { port?: number; prefix?: string } = {}): Promise<StaticServer> {
  const root = resolve(dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`There is no folder "${basename(root)}" to serve.`);
  const prefix = normalisePrefix(opts.prefix);

  const server: Server = createServer((req, res) => {
    const notFound = () => {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      return notFound();
    }
    if (prefix !== '/' && path === prefix.slice(0, -1)) {
      res.writeHead(301, { Location: prefix });
      res.end();
      return;
    }
    if (!path.startsWith(prefix)) return notFound();
    let rel = path.slice(prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = resolve(root, rel);
    if (!(file === root || file.startsWith(root + sep)) || !existsSync(file) || !statSync(file).isFile()) return notFound();
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': statSync(file).size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolveListen());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}${prefix}`,
    port,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

async function main(): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  function parse() {
    return parseArgs({ options: { port: { type: 'string' }, prefix: { type: 'string' } }, allowPositionals: true, strict: true });
  }
  try {
    parsed = parse();
  } catch (e) {
    console.error(`${e instanceof Error ? e.message : String(e)}\nUsage: tsx scripts/serve-static.ts <dir> [--port N] [--prefix /sub/]`);
    return 2;
  }
  const dir = parsed.positionals[0];
  if (!dir) {
    console.error('Usage: tsx scripts/serve-static.ts <dir> [--port N] [--prefix /sub/]');
    return 2;
  }
  const port = parsed.values.port === undefined ? 0 : Number(parsed.values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('--port must be a whole number from 0 to 65535.');
    return 2;
  }
  try {
    const s = await startStaticServer(resolve(process.env.INIT_CWD || process.cwd(), dir), { port, prefix: parsed.values.prefix });
    console.log(`Serving "${basename(resolve(dir))}" at ${s.url} (Ctrl+C stops it).`);
    const stop = () => void s.close().then(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return -1;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  const code = await main();
  if (code >= 0) process.exitCode = code;
}
