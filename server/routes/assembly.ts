// PUT and DELETE /api/models/:id/assembly (contracts sections 8 and 9). The override is validated
// against the cached model and written atomically; nothing here starts an export.

import type { FastifyInstance } from 'fastify';
import type { Model } from '../../shared/types';
import { deleteOverride, resolveAssembly, writeOverride } from '../assembly';
import { MESSAGES } from '../context';
import type { ServerContext } from '../context';
import { HttpError } from '../httpError';
import { validateAssembly } from '../../shared/validateAssembly';
import { inputAssemblySource } from './models';

type IdParams = { Params: { id: string } };

/** The model whose part ids an assembly is checked against, or an HttpError. */
function partsFor(ctx: ServerContext, id: string): Pick<Model, 'parts'> {
  const fx = ctx.fixture(id);
  if (fx) return fx.model;
  if (!ctx.entry(id)) throw new HttpError(404, MESSAGES.notFound);
  const cached = ctx.readCachedModel(id);
  if (!cached) throw new HttpError(400, MESSAGES.notExported);
  return cached;
}

export function registerAssemblyRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.put<IdParams & { Body: unknown }>('/api/models/:id/assembly', async (req) => {
    const { id } = req.params;
    const model = partsFor(ctx, id);
    if (req.body === undefined || req.body === null) throw new HttpError(400, MESSAGES.badJson);
    const v = validateAssembly(req.body, model);
    if (v.assembly === null) throw new HttpError(400, v.errors.join('\n'));
    writeOverride(ctx.overridesDir, id, req.body);
    return { assembly: v.assembly, warnings: v.warnings };
  });

  app.delete<IdParams>('/api/models/:id/assembly', async (req) => {
    const { id } = req.params;
    if (!ctx.fixture(id) && !ctx.entry(id)) throw new HttpError(404, MESSAGES.notFound);
    deleteOverride(ctx.overridesDir, id);
    const model = ctx.fixture(id)?.model ?? ctx.readCachedModel(id);
    // Without an export there are no part ids to validate against; the next GET reports the result.
    if (!model) return { assembly: null, warnings: [] };
    return resolveAssembly(model, inputAssemblySource(ctx, id));
  });
}
