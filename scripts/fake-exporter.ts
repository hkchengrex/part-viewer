// A stand-in for exporter/export_model.py with the same CLI (contracts section 5), for server tests.
//
//   node --import tsx scripts/fake-exporter.ts --job <job.json>
//   node --import tsx scripts/fake-exporter.ts --wait      (the job file path comes on standard input)
//
// Writes a copy of fixture-two-boxes into the job's `out` folder with the job's id, title and
// fingerprint, the version from exporter/version.json and `"assembly": null`, through temporary files
// and an atomic rename. The last stdout line is the status JSON (ASCII only); exit code 0 or 1.
//
// Environment, for tests:
//   PART_VIEWER_FAKE_EXPORTER_DELAY_MS   wait this long before writing anything
//   PART_VIEWER_FAKE_EXPORTER_FAIL       non-empty: fail without writing; a value other than "1" is the message
//   PART_VIEWER_FAKE_EXPORTER_COUNT_FILE append one line per run to this file (to count exporter runs)
//
// To make the server use it, set PART_VIEWER_EXPORTER to fakeExporterCommandLine().

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ExportJob, ExportResult, Model } from '../shared/types';
import { FIXTURES_DIR, REPO_ROOT, isMainModule, readExporterVersion, writeFileAtomic } from './lib/node';

export const FAKE_EXPORTER_ENV = {
  delayMs: 'PART_VIEWER_FAKE_EXPORTER_DELAY_MS',
  fail: 'PART_VIEWER_FAKE_EXPORTER_FAIL',
  countFile: 'PART_VIEWER_FAKE_EXPORTER_COUNT_FILE',
} as const;

export const FAKE_EXPORTER_PATH = `${REPO_ROOT}/scripts/fake-exporter.ts`;

/** tsx's loader as an absolute file URL, so the command works from any working directory. */
function tsxLoader(): string {
  try {
    return import.meta.resolve('tsx');
  } catch {
    return pathToFileURL(`${REPO_ROOT}/node_modules/tsx/dist/loader.mjs`).href;
  }
}

/** The fake exporter command as an argument array (append `--job <file>`). */
export function fakeExporterCommand(nodePath: string = process.execPath): string[] {
  return [nodePath.replace(/\\/g, '/'), '--import', tsxLoader(), FAKE_EXPORTER_PATH];
}

/** A PART_VIEWER_EXPORTER value that runs this script with the current Node and tsx. */
export function fakeExporterCommandLine(nodePath: string = process.execPath): string {
  return fakeExporterCommand(nodePath).map((a) => `"${a}"`).join(' ');
}

function printStatus(result: ExportResult): void {
  // ensure_ascii: escape everything outside printable ASCII.
  const line = JSON.stringify(result).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  process.stdout.write(`${line}\n`);
}

/** With `--wait`: the job file path, one line on standard input; null when the input closes empty. */
async function waitForJobPath(): Promise<string | null> {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    text += chunk as string;
    if (text.includes('\n')) break;
  }
  return text.split(/\r?\n/)[0].trim() || null;
}

function readJob(argv: string[]): ExportJob {
  const i = argv.indexOf('--job');
  if (i < 0 || !argv[i + 1]) throw new Error('usage: fake-exporter --job <job.json> | --wait');
  const job = JSON.parse(readFileSync(argv[i + 1], 'utf8').replace(/^﻿/, '')) as Partial<ExportJob>;
  for (const key of ['id', 'title', 'cad', 'fingerprint', 'out'] as const) {
    if (typeof job[key] !== 'string') throw new Error(`job file: missing ${key}`);
  }
  return job as ExportJob;
}

export async function runFakeExporter(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (argv.includes('--wait')) {
    // For tests of a waiting process that dies before it gets a job.
    if (argv.includes('--die-when-waiting')) return 3;
    const path = await waitForJobPath();
    if (path === null) return 0;
    argv = ['--job', path];
  }
  const started = Date.now();
  try {
    const job = readJob(argv);
    process.stderr.write(`fake exporter: job ${job.id}\n`);
    if (env[FAKE_EXPORTER_ENV.countFile]) appendFileSync(env[FAKE_EXPORTER_ENV.countFile]!, `${job.id}\n`);
    const delay = Number(env[FAKE_EXPORTER_ENV.delayMs] ?? 0);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    const fail = env[FAKE_EXPORTER_ENV.fail];
    if (fail) throw new Error(fail === '1' ? 'Forced failure of the fake exporter.' : fail);
    if (!existsSync(job.cad)) throw new Error('CAD file not found.');

    const src = join(FIXTURES_DIR, 'fixture-two-boxes');
    const model = JSON.parse(readFileSync(join(src, 'model.json'), 'utf8')) as Model;
    const glb = readFileSync(join(src, 'model.glb'));
    const out: Model = {
      ...model,
      id: job.id,
      title: job.title,
      kind: 'cad',
      fingerprint: job.fingerprint,
      exporter_version: readExporterVersion(),
      assembly: null,
      warnings: [],
    };
    mkdirSync(job.out, { recursive: true });
    writeFileAtomic(join(job.out, 'model.glb'), glb);
    writeFileAtomic(join(job.out, 'model.json'), `${JSON.stringify(out, null, 2)}\n`);
    const triangles = out.parts.reduce((s, p) => s + p.triangles, 0);
    printStatus({
      status: 'ok',
      id: job.id,
      parts: out.parts.length,
      triangles,
      seconds: Math.round((Date.now() - started) / 10) / 100,
      warnings: [],
    });
    return 0;
  } catch (e) {
    process.stderr.write(`fake exporter: ${(e as Error).message}\n`);
    printStatus({ status: 'error', message: (e as Error).message });
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  runFakeExporter(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
