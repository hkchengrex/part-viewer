// POST /api/upload (contracts sections 4 and 9): one CAD file and an optional assembly file. The CAD
// file is written under a name the server chooses into a temporary folder inside the data folder,
// exported, and deleted whether the export succeeds or fails. The answer is sent after all of that.

import { once } from 'node:events';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { Sha256 } from '../../shared/hash';
import { modelId, titleFromStem } from '../../shared/identity';
import { classifyInputSet } from '../../shared/inputSet';
import { extensionOf, fileStem, isCadName } from '../../shared/roles';
import type { FileRecord } from '../../shared/roles';
import type { ExportJob } from '../../shared/types';
import { utf8Decode } from '../../shared/utf8';
import { writeFileAtomic } from '../../scripts/lib/node';
import { MESSAGES, UPLOAD_TMP } from '../context';
import type { ServerContext } from '../context';
import { uploadFingerprint } from '../fingerprint';
import { HttpError } from '../httpError';
import { displayFileName, removeInside } from '../paths';

/** Text files (assembly candidates) are read into memory up to this size. */
const MAX_TEXT_BYTES = 20 * 1024 * 1024;

interface UploadedFile extends FileRecord {
  /** Raw bytes, for JSON files. */
  data?: Uint8Array;
  /** Where a CAD file was written, and its SHA-256. */
  path?: string;
  sha256?: string;
}

export function tooLarge(): HttpError {
  return new HttpError(413, MESSAGES.tooLarge);
}

/** Reads a stream to the end, counting bytes, keeping at most `keep` of them. */
async function readStream(stream: Readable, budget: { left: number }, keep: number): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = chunk as Buffer;
    budget.left -= buf.length;
    if (budget.left < 0) throw tooLarge();
    size += buf.length;
    if (size <= keep) chunks.push(buf);
  }
  return size <= keep ? new Uint8Array(Buffer.concat(chunks)) : null;
}

/** Streams a CAD file to `path` while hashing it. */
async function writeCad(stream: Readable, path: string, budget: { left: number }): Promise<string> {
  const hash = new Sha256();
  const out = createWriteStream(path);
  try {
    for await (const chunk of stream) {
      const buf = chunk as Buffer;
      budget.left -= buf.length;
      if (budget.left < 0) throw tooLarge();
      hash.update(buf);
      if (!out.write(buf)) await once(out, 'drain');
    }
  } finally {
    out.end();
    await once(out, 'close');
  }
  return hash.digestHex();
}

export function registerUploadRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/upload', async (req, reply) => {
    if (Number(req.headers['content-length'] ?? 0) > ctx.maxUploadBytes) throw tooLarge();
    if (!req.isMultipart()) throw new HttpError(400, MESSAGES.notMultipart);

    const tmpRoot = join(ctx.dataDir, UPLOAD_TMP);
    mkdirSync(tmpRoot, { recursive: true });
    const tmp = mkdtempSync(join(tmpRoot, 'upload-'));
    try {
      const files: UploadedFile[] = [];
      const budget = { left: ctx.maxUploadBytes };
      for await (const part of req.parts({ limits: { fileSize: ctx.maxUploadBytes } })) {
        if (part.type !== 'file') continue;
        if (part.fieldname !== 'files') {
          await readStream(part.file, budget, 0);
          continue;
        }
        const name = displayFileName(part.filename ?? '');
        if (isCadName(name)) {
          // The server's own name; only the extension (from a fixed list) comes from the client.
          const path = join(tmp, `cad-${files.length}${extensionOf(name)}`);
          const sha256 = await writeCad(part.file, path, budget);
          files.push({ name, path, sha256 });
        } else if (extensionOf(name) === '.json') {
          const data = await readStream(part.file, budget, MAX_TEXT_BYTES);
          files.push(data ? { name, data, text: utf8Decode(data) } : { name });
        } else {
          await readStream(part.file, budget, 0);
          files.push({ name });
        }
        if (part.file.truncated) throw tooLarge();
      }

      const set = classifyInputSet(files, { modelOpen: false });
      if (!set.ok) throw new HttpError(400, set.message);
      if (set.kind !== 'cad') throw new HttpError(400, MESSAGES.meshUpload);
      const cad = set.cad;
      const title = titleFromStem(fileStem(cad.name));
      const id = modelId(title, cad.sha256!);
      const assemblyData = set.assembly?.data ?? null;
      const dir = ctx.modelDir(id);

      const existing = ctx.registry.get(id);
      const cached = existing?.origin === 'upload' ? ctx.readCachedModel(id) : null;
      if (cached && cached.exporter_version >= ctx.exporterVersion) {
        if (assemblyData) writeFileAtomic(join(dir, 'input.assembly.json'), assemblyData);
        ctx.registry.touch(id);
        return { id };
      }

      const hadEarlier = existsSync(join(dir, 'model.json'));
      const job: ExportJob = { id, title, cad: cad.path!, fingerprint: uploadFingerprint(cad.sha256!, ctx.exporterVersion), out: dir };
      const outcome = await ctx.queue.run(job, ctx.knownPaths());
      if (!outcome.ok) {
        if (!hadEarlier) {
          try {
            removeInside([ctx.dataDir], dir);
          } catch {
            // Left for a later removal; nothing is registered.
          }
        }
        return reply.code(500).send({ error: outcome.message });
      }
      if (assemblyData) writeFileAtomic(join(dir, 'input.assembly.json'), assemblyData);
      ctx.registry.put({ id, title, kind: 'cad', origin: 'upload' });
      return { id };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_FILES_LIMIT' || code === 'FST_PARTS_LIMIT' || code === 'FST_FIELDS_LIMIT') throw tooLarge();
      throw e;
    } finally {
      removeInside([ctx.dataDir], tmp);
    }
  });
}
