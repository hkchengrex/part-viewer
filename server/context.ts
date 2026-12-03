// Server state shared by the routes: configuration, registry, export queue, remembered failures and
// the committed fixtures, plus the model loading logic of contracts section 9.

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PartViewerConfig } from '../shared/config';
import { isValidModelId } from '../shared/identity';
import { baseName } from '../shared/roles';
import type { ExportJob, Model, ModelListEntry, RegistryEntry } from '../shared/types';
import { stripBom } from '../shared/utf8';
import { FIXTURES_DIR, readExporterVersion } from '../scripts/lib/node';
import { ExportQueue, jobsDir, logsDir } from './exportQueue';
import type { ExportOutcome } from './exportQueue';
import { linkedFingerprint } from './fingerprint';
import { linkedAssemblyPath, normalizeAbsolute, removeInside } from './paths';
import { Registry } from './registry';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export const MESSAGES = {
  notFound: 'Model not found.',
  routeNotFound: 'Not found.',
  fixtureDelete: 'Fixtures are part of the viewer and cannot be removed.',
  missingFiles: 'The stored files of this model are missing. Open the file again to restore it.',
  tooLarge: 'The upload is larger than 200 MB. Open the file by path instead, or reduce its size.',
  meshUpload: 'Mesh files are opened in the browser, not uploaded.',
  notMultipart: 'The request must be sent as multipart form data.',
  badJson: 'The request body is not valid JSON.',
  notExported: 'The model has not been exported yet. Open it once, then save its assembly.',
  internal: 'The server could not complete the request. Try again; if it keeps failing, restart the viewer.',
} as const;

/** Warnings and messages whose wording the contract fixes (section 9). */
export const exportFailedWarning = (message: string) => `Export failed: ${message.trim().replace(/\.+$/, '')}. Showing the last good export.`;
export const sourceMissingMessage = (fileName: string) => `Source file not found: ${fileName}.`;
export const OLDER_EXPORTER_WARNING = 'Exported by an older version of the viewer. Drop the file again to refresh it.';

/** The temporary folder for uploads, inside the data folder; its name can never be a model id. */
export const UPLOAD_TMP = '_tmp';

interface Fixture {
  entry: ModelListEntry;
  dir: string;
  model: Model;
}

export interface ContextOptions {
  config: PartViewerConfig;
  exporterVersion?: number;
  maxUploadBytes?: number;
  exportTimeoutMs?: number;
  maxExportProcesses?: number;
}

/** What GET /api/models/:id resolves to before the assembly is attached. */
export type ModelLookup =
  | { status: 200; model: Model; extraWarnings: string[] }
  | { status: 202 }
  | { status: 404 | 500; message: string };

export class ServerContext {
  readonly config: PartViewerConfig;
  readonly dataDir: string;
  readonly overridesDir: string;
  readonly exporterVersion: number;
  readonly maxUploadBytes: number;
  readonly registry: Registry;
  readonly queue: ExportQueue;
  /** The last failure per model, remembered for the fingerprint it failed on. */
  readonly failures = new Map<string, { fingerprint: string; message: string }>();
  readonly fixtures = new Map<string, Fixture>();

  constructor(opts: ContextOptions) {
    this.config = opts.config;
    this.dataDir = normalizeAbsolute(opts.config.dataDir);
    this.overridesDir = normalizeAbsolute(opts.config.overridesDir);
    this.exporterVersion = opts.exporterVersion ?? readExporterVersion();
    this.maxUploadBytes = opts.maxUploadBytes ?? MAX_UPLOAD_BYTES;
    mkdirSync(this.dataDir, { recursive: true });
    mkdirSync(this.overridesDir, { recursive: true });
    mkdirSync(jobsDir(this.dataDir), { recursive: true });
    mkdirSync(logsDir(this.dataDir), { recursive: true });
    this.cleanUploadLeftovers();
    this.registry = new Registry(this.dataDir);
    this.queue = new ExportQueue({
      command: opts.config.exporterCommand,
      dataDir: this.dataDir,
      timeoutMs: opts.exportTimeoutMs,
      maxProcesses: opts.maxExportProcesses,
      warm: opts.config.exporterWarm,
    });
    this.loadFixtures();
  }

  /** Temporary upload folders left behind by a crash. */
  private cleanUploadLeftovers(): void {
    const tmp = join(this.dataDir, UPLOAD_TMP);
    if (!existsSync(tmp)) return;
    for (const name of readdirSync(tmp)) removeInside([this.dataDir], join(tmp, name));
  }

  private loadFixtures(): void {
    const indexFile = join(FIXTURES_DIR, 'index.json');
    if (!existsSync(indexFile)) return;
    const index = JSON.parse(stripBom(readFileSync(indexFile, 'utf8'))) as ModelListEntry[];
    for (const entry of index) {
      const dir = join(FIXTURES_DIR, entry.id);
      const model = JSON.parse(stripBom(readFileSync(join(dir, 'model.json'), 'utf8'))) as Model;
      this.fixtures.set(entry.id, { entry: { ...entry, origin: 'fixture', opened_at: null }, dir, model });
    }
  }

  fixture(id: string): Fixture | undefined {
    return this.fixtures.get(id);
  }

  fixtureList(): ModelListEntry[] {
    return [...this.fixtures.values()].map((f) => ({ ...f.entry }));
  }

  /** A registered model's entry; undefined for ids that are not valid or not registered. */
  entry(id: string): RegistryEntry | undefined {
    return isValidModelId(id) ? this.registry.get(id) : undefined;
  }

  modelDir(id: string): string {
    if (!isValidModelId(id)) throw new Error('Invalid model id.');
    return `${this.dataDir}/${id}`;
  }

  /** The stored model.json of a registered model, or null when missing or unreadable. */
  readCachedModel(id: string): Model | null {
    const file = join(this.modelDir(id), 'model.json');
    try {
      return JSON.parse(stripBom(readFileSync(file, 'utf8'))) as Model;
    } catch {
      return null;
    }
  }

  /** The input set's assembly file of a registered model (contracts section 8). */
  inputAssemblyPath(entry: RegistryEntry): string {
    if (entry.origin === 'link' && entry.cad) return linkedAssemblyPath(entry.cad);
    return join(this.modelDir(entry.id), 'input.assembly.json');
  }

  /** Paths that must never reach a client, for message scrubbing. */
  knownPaths(entry?: RegistryEntry): string[] {
    return [entry?.cad ?? '', this.dataDir, this.overridesDir, this.config.root].filter(Boolean);
  }

  /** Starts (or joins) the export of a linked model and records its outcome. */
  startLinkedExport(entry: RegistryEntry, fingerprint: string): Promise<ExportOutcome> {
    const job: ExportJob = { id: entry.id, title: entry.title, cad: entry.cad!, fingerprint, out: this.modelDir(entry.id) };
    return this.queue.run(job, this.knownPaths(entry)).then((outcome) => {
      if (outcome.ok) this.failures.delete(entry.id);
      else this.failures.set(entry.id, { fingerprint, message: outcome.message });
      if (!this.registry.has(entry.id)) this.removeModelFiles(entry.id);
      return outcome;
    });
  }

  /** The loading protocol for GET /api/models/:id (contracts section 9), without the assembly. */
  lookupModel(id: string): ModelLookup {
    const entry = this.entry(id);
    if (!entry) return { status: 404, message: MESSAGES.notFound };
    const cached = this.readCachedModel(id);

    if (entry.origin !== 'link') {
      if (!cached) return { status: 500, message: MESSAGES.missingFiles };
      const extra = entry.origin === 'upload' && cached.exporter_version < this.exporterVersion ? [OLDER_EXPORTER_WARNING] : [];
      return { status: 200, model: cached, extraWarnings: extra };
    }

    const fingerprint = entry.cad ? linkedFingerprint(entry.cad, this.exporterVersion) : null;
    if (fingerprint === null) {
      const message = sourceMissingMessage(baseName(entry.cad ?? '') || 'unknown');
      return cached ? { status: 200, model: cached, extraWarnings: [message] } : { status: 500, message };
    }
    if (cached && cached.fingerprint === fingerprint) return { status: 200, model: cached, extraWarnings: [] };
    if (this.queue.isRunning(id)) return { status: 202 };
    const failure = this.failures.get(id);
    if (failure && failure.fingerprint === fingerprint) {
      return cached ? { status: 200, model: cached, extraWarnings: [exportFailedWarning(failure.message)] } : { status: 500, message: failure.message };
    }
    void this.startLinkedExport(entry, fingerprint);
    return { status: 202 };
  }

  /** GET /api/models/:id/status: never starts an export. */
  status(id: string): { state: 'ready' | 'exporting' | 'error'; message?: string } | null {
    if (this.fixtures.has(id)) return { state: 'ready' };
    const entry = this.entry(id);
    if (!entry) return null;
    if (this.queue.isRunning(id)) return { state: 'exporting' };
    if (entry.origin === 'link') {
      const fingerprint = entry.cad ? linkedFingerprint(entry.cad, this.exporterVersion) : null;
      if (fingerprint === null) {
        if (this.readCachedModel(id)) return { state: 'ready' };
        return { state: 'error', message: sourceMissingMessage(baseName(entry.cad ?? '') || 'unknown') };
      }
      const failure = this.failures.get(id);
      if (failure && failure.fingerprint === fingerprint) return { state: 'error', message: failure.message };
    }
    return { state: 'ready' };
  }

  /** Deletes everything the viewer stored for a model; never a linked source file. */
  removeModelFiles(id: string): void {
    const bases = [this.dataDir, this.overridesDir];
    const targets = [
      this.modelDir(id),
      join(jobsDir(this.dataDir), `${id}.json`),
      join(logsDir(this.dataDir), `${id}.log`),
      join(this.overridesDir, `${id}.json`),
    ];
    for (const t of targets) {
      try {
        removeInside(bases, t);
      } catch {
        // A file still held open (for example by an exporter being stopped) is left for later.
      }
    }
  }

  close(): void {
    this.queue.close();
  }
}
