// Runs the exporter (contracts section 5): one export per model at a time, at most `maxProcesses`
// exporter processes in total, each with a timeout. Job files go to data/_jobs, stderr to data/_logs.
//
// With `warm`, one exporter process is started ahead of time with `--wait`: it loads FreeCAD and
// waits for a job on its standard input, so an export does not pay for the start-up (about 0.35 s).
// Each process still handles one job and exits; the next one is started when an export finishes.

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExportJob, ExportResult, Model } from '../shared/types';
import { stripBom } from '../shared/utf8';
import { writeFileAtomic } from '../scripts/lib/node';
import { checkModelJson } from '../scripts/validate-model';
import { scrubPaths } from './paths';

export type ExportOutcome = { ok: true; warnings: string[] } | { ok: false; message: string };

export interface ExportQueueOptions {
  /** The exporter command without `--job <file>`. */
  command: string[];
  dataDir: string;
  maxProcesses?: number;
  timeoutMs?: number;
  /** The command understands `--wait`; `prewarm()` then keeps one process waiting for the next job. */
  warm?: boolean;
}

interface WarmProcess {
  child: ChildProcess;
  /** What it wrote to stderr while waiting; goes to the log of the job it gets. */
  stderr: Buffer[];
  taken: boolean;
  exited: boolean;
}

export const DEFAULT_EXPORT_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_PROCESSES = 2;

export function jobsDir(dataDir: string): string {
  return join(dataDir, '_jobs');
}

export function logsDir(dataDir: string): string {
  return join(dataDir, '_logs');
}

/** The last non-empty line of the exporter's stdout, parsed as its status object. */
export function parseExporterResult(stdout: string): ExportResult | null {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) return null;
  try {
    const v = JSON.parse(last) as Partial<ExportResult> & { status?: unknown };
    if (v.status === 'ok') return { status: 'ok', id: String(v.id ?? ''), parts: Number(v.parts), triangles: Number(v.triangles), seconds: Number(v.seconds), warnings: Array.isArray(v.warnings) ? v.warnings.map(String) : [] };
    if (v.status === 'error') return { status: 'error', message: typeof v.message === 'string' && v.message ? v.message : 'The exporter reported an error.' };
  } catch {
    // Not JSON: treated as no result.
  }
  return null;
}

export class ExportQueue {
  private readonly command: string[];
  private readonly dataDir: string;
  private readonly maxProcesses: number;
  private readonly timeoutMs: number;
  private readonly warmEnabled: boolean;
  private warmWanted = false;
  private warm: WarmProcess | null = null;
  private readonly running = new Map<string, Promise<ExportOutcome>>();
  private readonly waiting: (() => void)[] = [];
  private readonly children = new Set<ChildProcess>();
  private active = 0;
  private closed = false;
  /** The largest number of exporter processes that ran at the same time (for tests). */
  peakProcesses = 0;
  /** How many exporter processes were started (for tests). */
  started = 0;

  constructor(opts: ExportQueueOptions) {
    if (opts.command.length === 0) throw new Error('The exporter command is empty.');
    this.command = opts.command;
    this.dataDir = opts.dataDir;
    this.maxProcesses = opts.maxProcesses ?? DEFAULT_MAX_PROCESSES;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_EXPORT_TIMEOUT_MS;
    this.warmEnabled = opts.warm ?? false;
  }

  /** True while an exporter process is waiting for the next job (for tests). */
  get hasWarmProcess(): boolean {
    return this.warm !== null && !this.warm.exited;
  }

  /**
   * Starts the exporter process that waits for the next job, unless one is waiting or the queue was
   * built without `warm`. Called once by the server when it starts; after that every finished
   * export starts the next one. A waiting process that dies is not replaced until then.
   */
  prewarm(): void {
    this.warmWanted = true;
    this.startWarm();
  }

  private startWarm(): void {
    if (!this.warmEnabled || !this.warmWanted || this.closed || this.warm) return;
    const [exe, ...args] = this.command;
    let child: ChildProcess;
    try {
      child = spawn(exe, [...args, '--wait'], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    } catch {
      return;
    }
    const warm: WarmProcess = { child, stderr: [], taken: false, exited: false };
    const gone = () => {
      warm.exited = true;
      if (this.warm === warm) this.warm = null;
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin?.on('error', () => undefined);
    child.stderr?.on('data', (d: Buffer) => {
      if (!warm.taken) warm.stderr.push(d);
    });
    this.warm = warm;
  }

  private takeWarm(): WarmProcess | null {
    const warm = this.warm;
    this.warm = null;
    if (!warm || warm.exited || !warm.child.stdin?.writable) {
      warm?.child.kill('SIGKILL');
      return null;
    }
    warm.taken = true;
    return warm;
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  /** The running export of a model, if any. */
  current(id: string): Promise<ExportOutcome> | undefined {
    return this.running.get(id);
  }

  /**
   * Runs an export for `job.id`, or joins the one already running for that id. Never rejects.
   * `knownPaths` are removed from any message that reaches a client.
   */
  run(job: ExportJob, knownPaths: readonly string[] = []): Promise<ExportOutcome> {
    const existing = this.running.get(job.id);
    if (existing) return existing;
    const p = this.runQueued(job, [...knownPaths, job.cad, job.out, this.dataDir])
      .catch((e: unknown): ExportOutcome => ({ ok: false, message: scrubPaths(e instanceof Error ? e.message : String(e), [job.cad, this.dataDir]) }))
      .finally(() => this.running.delete(job.id));
    this.running.set(job.id, p);
    return p;
  }

  /** Kills every running exporter and refuses new work. */
  close(): void {
    this.closed = true;
    this.warm?.child.kill('SIGKILL');
    this.warm = null;
    for (const child of this.children) child.kill('SIGKILL');
    for (const wake of this.waiting.splice(0)) wake();
  }

  private async acquire(): Promise<void> {
    while (this.active >= this.maxProcesses && !this.closed) {
      await new Promise<void>((r) => this.waiting.push(r));
    }
    this.active++;
  }

  private release(): void {
    this.active--;
    this.waiting.shift()?.();
  }

  private async runQueued(job: ExportJob, known: string[]): Promise<ExportOutcome> {
    await this.acquire();
    try {
      if (this.closed) return { ok: false, message: 'The server is shutting down.' };
      return await this.spawnExporter(job, known);
    } finally {
      this.release();
    }
  }

  private spawnExporter(job: ExportJob, known: string[]): Promise<ExportOutcome> {
    const jobFile = join(jobsDir(this.dataDir), `${job.id}.json`);
    const logFile = join(logsDir(this.dataDir), `${job.id}.log`);
    mkdirSync(logsDir(this.dataDir), { recursive: true });
    writeFileAtomic(jobFile, `${JSON.stringify(job, null, 2)}\n`);
    mkdirSync(job.out, { recursive: true });

    return new Promise<ExportOutcome>((resolveOutcome) => {
      const [exe, ...args] = this.command;
      const log = createWriteStream(logFile, { flags: 'w' });
      let stdout = '';
      let timedOut = false;
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (outcome: ExportOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        log.end();
        resolveOutcome(outcome);
      };

      let child: ChildProcess;
      const warm = this.takeWarm();
      if (warm) {
        child = warm.child;
        for (const d of warm.stderr) log.write(d);
        child.stdin?.end(`${jobFile}\n`, 'utf8');
      } else {
        try {
          child = spawn(exe, [...args, '--job', jobFile], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
        } catch (e) {
          finish({ ok: false, message: `The exporter could not be started: ${scrubPaths((e as Error).message, known)}` });
          return;
        }
      }
      this.started++;
      this.children.add(child);
      this.peakProcesses = Math.max(this.peakProcesses, this.children.size);

      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (d: string) => {
        stdout += d;
        if (stdout.length > 1_000_000) stdout = stdout.slice(-100_000);
      });
      child.stderr?.on('data', (d: Buffer) => log.write(d));
      child.on('error', (e) => {
        this.children.delete(child);
        finish({ ok: false, message: `The exporter could not be started: ${scrubPaths(e.message, known)}` });
      });
      child.on('close', (code) => {
        this.children.delete(child);
        this.startWarm();
        if (timedOut) {
          finish({ ok: false, message: `The export took longer than ${Math.round(this.timeoutMs / 60000) || 1} minutes and was stopped` });
          return;
        }
        const result = parseExporterResult(stdout);
        if (result?.status === 'error') {
          finish({ ok: false, message: scrubPaths(result.message, known) });
          return;
        }
        if (!result || code !== 0) {
          finish({ ok: false, message: `The exporter stopped without a result (exit code ${code ?? 'none'})` });
          return;
        }
        const problem = checkOutput(job);
        if (problem) {
          finish({ ok: false, message: problem });
          return;
        }
        finish({ ok: true, warnings: result.warnings.map((w) => scrubPaths(w, known)) });
      });
    });
  }
}

/** Confirms the exporter wrote a model.json for this job. Returns a message, or null when it did. */
function checkOutput(job: ExportJob): string | null {
  const file = join(job.out, 'model.json');
  if (!existsSync(file) || !existsSync(join(job.out, 'model.glb'))) return 'The exporter reported success but wrote no model';
  let model: Model;
  try {
    model = JSON.parse(stripBom(readFileSync(file, 'utf8'))) as Model;
  } catch {
    return 'The exporter wrote a model.json that is not valid JSON';
  }
  const problems = checkModelJson(model);
  if (problems.length) return `The exporter wrote an invalid model (${problems[0]})`;
  if (model.fingerprint !== job.fingerprint || model.id !== job.id) return 'The exporter wrote a model for a different job';
  return null;
}
