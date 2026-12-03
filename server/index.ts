// The part viewer server (contracts sections 4, 8 and 9): resolves input sets, keeps the registry of
// opened models, runs the exporter when a linked file changes, chooses and validates assembly data,
// and serves the API and the built web app. Bound to 127.0.0.1 only.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import type { PartViewerConfig } from '../shared/config';
import { REPO_ROOT, isMainModule, loadConfig, serverPidFile } from '../scripts/lib/node';
import { MESSAGES, ServerContext } from './context';
import type { ContextOptions } from './context';
import { HttpError } from './httpError';
import { scrubPaths } from './paths';
import { requestGuard } from './requestGuard';
import { registerAssemblyRoutes } from './routes/assembly';
import { registerMeshesRoute } from './routes/meshes';
import { registerModelRoutes } from './routes/models';
import { registerOpenRoute } from './routes/open';
import { registerUploadRoute } from './routes/upload';

export interface ServerOptions {
  config: PartViewerConfig;
  /** Folder of the built app; defaults to web/dist. */
  webDist?: string;
  logger?: boolean;
  /** For tests: the exporter version (default: exporter/version.json). */
  exporterVersion?: number;
  /** For tests: the upload size limit in bytes (default 200 MB). */
  maxUploadBytes?: number;
  /** For tests: the export timeout in ms (default 10 minutes). */
  exportTimeoutMs?: number;
}

declare module 'fastify' {
  interface FastifyInstance {
    pv: ServerContext;
  }
}

/** Limit for JSON request bodies (assembly overrides, open requests). Uploads have their own limit. */
export const MAX_JSON_BYTES = 10 * 1024 * 1024;

export const JSON_TOO_LARGE = {
  assembly: `The assembly file is too large: the limit is ${MAX_JSON_BYTES / (1024 * 1024)} MB. Remove unused entries from it and save again.`,
  other: `The request body is too large: JSON requests are limited to ${MAX_JSON_BYTES / (1024 * 1024)} MB. Send a smaller body.`,
} as const;

function clientMessage(err: FastifyError | HttpError, ctx: ServerContext, req: FastifyRequest): { status: number; message: string } {
  if (err instanceof HttpError) return { status: err.statusCode, message: scrubPaths(err.message, ctx.knownPaths()) };
  const code = (err as FastifyError).code;
  const status = (err as FastifyError).statusCode ?? 500;
  if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || (err as { name?: string }).name === 'SyntaxError') {
    return { status: 400, message: MESSAGES.badJson };
  }
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE' && !req.isMultipart()) {
    // Only uploads have a 413 in the contract; an oversized JSON body is a bad request.
    return { status: 400, message: req.routeOptions.url === '/api/models/:id/assembly' ? JSON_TOO_LARGE.assembly : JSON_TOO_LARGE.other };
  }
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE' || code === 'FST_REQ_FILE_TOO_LARGE' || status === 413) return { status: 413, message: MESSAGES.tooLarge };
  if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') return { status: 400, message: MESSAGES.notMultipart };
  if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return { status: 415, message: 'The request has an unsupported content type.' };
  if (status >= 400 && status < 500) return { status, message: scrubPaths(err.message || 'Bad request.', ctx.knownPaths()) };
  return { status: 500, message: MESSAGES.internal };
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const ctxOpts: ContextOptions = {
    config: opts.config,
    exporterVersion: opts.exporterVersion,
    maxUploadBytes: opts.maxUploadBytes,
    exportTimeoutMs: opts.exportTimeoutMs,
  };
  const ctx = new ServerContext(ctxOpts);
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: MAX_JSON_BYTES });
  app.decorate('pv', ctx);
  const webDist = opts.webDist ?? join(REPO_ROOT, 'web', 'dist');

  app.addHook('onRequest', requestGuard({ server: opts.config.port, vite: opts.config.vitePort }));
  app.addHook('onClose', async () => ctx.close());
  // Only a server that listens keeps an exporter process ready; tests that inject requests do not.
  app.addHook('onListen', async () => ctx.queue.prewarm());
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  await app.register(fastifyMultipart, {
    limits: { fileSize: ctx.maxUploadBytes, files: 50, fields: 20, parts: 100, fieldSize: ctx.maxUploadBytes },
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const { status, message } = clientMessage(err, ctx, req);
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: message });
  });

  app.get('/api/health', async () => ({ ok: true }));
  registerModelRoutes(app, ctx);
  registerOpenRoute(app, ctx);
  registerUploadRoute(app, ctx);
  registerMeshesRoute(app, ctx);
  registerAssemblyRoutes(app, ctx);

  // Looked up per request (wildcard route, existence checked in the fallback), so a build made while
  // the server runs is served at once, including its new hashed asset names.
  await app.register(fastifyStatic, { root: webDist, wildcard: true });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/data/') || req.method !== 'GET') {
      return reply.code(404).send({ error: MESSAGES.routeNotFound });
    }
    if (!existsSync(join(webDist, 'index.html'))) {
      return reply.code(503).type('text/plain; charset=utf-8').send('The web app is not built. Run npm run build.');
    }
    return reply.sendFile('index.html');
  });

  return app;
}

if (isMainModule(import.meta.url)) {
  const config = loadConfig();
  const app = await buildServer({ config });
  try {
    await app.listen({ host: '127.0.0.1', port: config.port });
  } catch (e) {
    const code = (e as { code?: string }).code;
    console.error(code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Stop the other server or set PORT.` : `The server could not start: ${(e as Error).message}`);
    process.exit(1);
  }
  console.log(`Part viewer on http://127.0.0.1:${config.port}/`);
  // For `npm run stop`: the server started by `npm run open` has no terminal to end it from.
  const pidFile = serverPidFile(config);
  mkdirSync(config.dataDir, { recursive: true });
  writeFileSync(pidFile, String(process.pid));
  const stop = () => {
    rmSync(pidFile, { force: true });
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
