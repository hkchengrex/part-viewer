// POST /api/meshes (contracts section 9): stores a mesh model converted in the browser.
// Fields: `model` (JSON text, assembly null), `glb` (file), optional `assembly` (JSON text).

import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { sha256Hex } from '../../shared/hash';
import { isValidModelId, meshModelId } from '../../shared/identity';
import { checkModelSchema } from '../../shared/schemas';
import type { Model } from '../../shared/types';
import { stripBom, utf8Decode } from '../../shared/utf8';
import { writeFileAtomic } from '../../scripts/lib/node';
import { validateModelFiles } from '../../scripts/validate-model';
import { MESSAGES } from '../context';
import type { ServerContext } from '../context';
import { HttpError } from '../httpError';
import { tooLarge } from './upload';

const invalid = (why: string) => new HttpError(400, `Invalid mesh model: ${why}`);

async function readAll(stream: Readable, budget: { left: number }): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    const buf = chunk as Buffer;
    budget.left -= buf.length;
    if (budget.left < 0) throw tooLarge();
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export function registerMeshesRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/meshes', async (req) => {
    if (Number(req.headers['content-length'] ?? 0) > ctx.maxUploadBytes) throw tooLarge();
    if (!req.isMultipart()) throw new HttpError(400, MESSAGES.notMultipart);

    const fields = new Map<string, Uint8Array>();
    const budget = { left: ctx.maxUploadBytes };
    try {
      for await (const part of req.parts({ limits: { fileSize: ctx.maxUploadBytes, fieldSize: ctx.maxUploadBytes } })) {
        if (part.type === 'file') {
          const data = await readAll(part.file, budget);
          if (part.file.truncated) throw tooLarge();
          if (!fields.has(part.fieldname)) fields.set(part.fieldname, data);
        } else {
          if (part.valueTruncated) throw tooLarge();
          const value = typeof part.value === 'string' ? part.value : JSON.stringify(part.value);
          const data = Buffer.from(value, 'utf8');
          budget.left -= data.length;
          if (budget.left < 0) throw tooLarge();
          if (!fields.has(part.fieldname)) fields.set(part.fieldname, new Uint8Array(data));
        }
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_FILES_LIMIT' || code === 'FST_PARTS_LIMIT' || code === 'FST_FIELDS_LIMIT') throw tooLarge();
      throw e;
    }

    const modelBytes = fields.get('model');
    const glb = fields.get('glb');
    if (!modelBytes || !glb) throw invalid('the fields "model" and "glb" are required.');
    let model: Model;
    try {
      model = JSON.parse(stripBom(utf8Decode(modelBytes))) as Model;
    } catch {
      throw invalid('model is not valid JSON.');
    }
    const schema = checkModelSchema(model);
    if (schema.length) throw invalid(schema[0]);
    if (model.assembly !== null) throw invalid('assembly must be null.');
    if (model.kind !== 'mesh') throw invalid('kind must be "mesh".');
    if (!isValidModelId(model.id) || model.id !== meshModelId(model.title, glb)) {
      throw invalid('the id does not match the title and the GLB.');
    }
    if (model.fingerprint !== sha256Hex(glb)) throw invalid('the fingerprint is not the SHA-256 of the GLB.');
    const problems = validateModelFiles(model, glb);
    if (problems.length) throw invalid(problems[0]);

    const assembly = fields.get('assembly');
    const dir = ctx.modelDir(model.id);
    writeFileAtomic(join(dir, 'model.glb'), glb);
    writeFileAtomic(join(dir, 'model.json'), `${JSON.stringify(model, null, 2)}\n`);
    if (assembly && assembly.length > 0) writeFileAtomic(join(dir, 'input.assembly.json'), assembly);
    if (ctx.registry.get(model.id)?.origin === 'mesh') ctx.registry.touch(model.id);
    else ctx.registry.put({ id: model.id, title: model.title, kind: 'mesh', origin: 'mesh' });
    return { id: model.id };
  });
}
