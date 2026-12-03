// GET /api/models, GET /api/models/:id, GET /api/models/:id/status, DELETE /api/models/:id and
// GET /data/:id/model.glb (contracts section 9).

import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { ModelListEntry } from '../../shared/types';
import { chooseAssembly, readAssemblyFile, withAssembly } from '../assembly';
import type { AssemblySource } from '../assembly';
import { MESSAGES } from '../context';
import type { ServerContext } from '../context';

type IdParams = { Params: { id: string } };

/** The input-set assembly of a fixture or registered model. */
export function inputAssemblySource(ctx: ServerContext, id: string): AssemblySource {
  const fx = ctx.fixture(id);
  if (fx) return fx.model.assembly ? { kind: 'value', value: fx.model.assembly } : { kind: 'none' };
  const entry = ctx.entry(id);
  return entry ? readAssemblyFile(ctx.inputAssemblyPath(entry)) : { kind: 'none' };
}

export function registerModelRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get<{ Querystring: { fixtures?: string } }>('/api/models', async (req) => {
    const list: ModelListEntry[] = ctx.registry.listEntries();
    if (req.query.fixtures === '1') list.push(...ctx.fixtureList());
    return list;
  });

  app.get<IdParams>('/api/models/:id', async (req, reply) => {
    const { id } = req.params;
    const fx = ctx.fixture(id);
    if (fx) {
      const base = { ...fx.model, assembly: null };
      return withAssembly(base, chooseAssembly(base, ctx.overridesDir, id, inputAssemblySource(ctx, id)));
    }
    const found = ctx.lookupModel(id);
    if (found.status === 202) return reply.code(202).send({ state: 'exporting' });
    if (found.status !== 200) return reply.code(found.status).send({ error: found.message });
    ctx.registry.touch(id);
    const model = { ...found.model, assembly: null };
    return withAssembly(model, chooseAssembly(model, ctx.overridesDir, id, inputAssemblySource(ctx, id)), found.extraWarnings);
  });

  app.get<IdParams>('/api/models/:id/status', async (req, reply) => {
    const status = ctx.status(req.params.id);
    if (!status) return reply.code(404).send({ error: MESSAGES.notFound });
    return status;
  });

  app.delete<IdParams>('/api/models/:id', async (req, reply) => {
    const { id } = req.params;
    if (ctx.fixture(id)) return reply.code(400).send({ error: MESSAGES.fixtureDelete });
    if (!ctx.entry(id)) return reply.code(404).send({ error: MESSAGES.notFound });
    ctx.registry.remove(id);
    ctx.failures.delete(id);
    ctx.removeModelFiles(id);
    return reply.code(204).send();
  });

  app.get<IdParams>('/data/:id/model.glb', async (req, reply) => {
    const { id } = req.params;
    const fx = ctx.fixture(id);
    let file: string | null = null;
    if (fx) file = join(fx.dir, 'model.glb');
    else if (ctx.entry(id)) file = join(ctx.modelDir(id), 'model.glb');
    if (!file || !existsSync(file)) return reply.code(404).send({ error: MESSAGES.routeNotFound });
    reply.type('model/gltf-binary').header('Cache-Control', 'public, max-age=31536000, immutable');
    return reply.send(createReadStream(file));
  });
}
