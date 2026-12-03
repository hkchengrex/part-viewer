// POST /api/open (contracts sections 4 and 9): registers a CAD file linked in place. Does not export.

import type { FastifyInstance } from 'fastify';
import { linkedModelId } from '../../shared/identity';
import type { ServerContext } from '../context';
import { resolveOpenTarget } from '../paths';

export function registerOpenRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post<{ Body: unknown }>('/api/open', async (req, reply) => {
    const body = req.body as { path?: unknown } | null | undefined;
    const target = resolveOpenTarget(typeof body === 'object' && body !== null ? body.path : undefined);
    if (!target.ok) return reply.code(400).send({ error: target.message });
    const { id, title } = linkedModelId(target.cad);
    const existing = ctx.registry.get(id);
    if (existing && existing.origin === 'link') {
      ctx.registry.touch(id);
    } else {
      // A different origin with the same id is practically impossible (different hash inputs); the link wins.
      ctx.registry.put({ id, title, kind: 'cad', origin: 'link', cad: target.cad });
    }
    return { id };
  });
}
