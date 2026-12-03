// The exporter process that is started ahead of the next export (`--wait`).

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeExporterCommand } from '../scripts/fake-exporter';
import type { ExportJob } from '../shared/types';
import { ExportQueue, jobsDir, logsDir } from './exportQueue';
import { makeTestDirs, waitFor, writeCad } from './testSupport';

const dirs = makeTestDirs('server-export-queue');
const queues: ExportQueue[] = [];
afterEach(() => {
  for (const q of queues.splice(0)) q.close();
});

function makeQueue(warm: boolean, command: string[] = fakeExporterCommand()): ExportQueue {
  mkdirSync(jobsDir(dirs.dataDir), { recursive: true });
  mkdirSync(logsDir(dirs.dataDir), { recursive: true });
  const q = new ExportQueue({ command, dataDir: dirs.dataDir, warm });
  queues.push(q);
  return q;
}

function job(name: string): ExportJob {
  return { id: `${name}-00000000`, title: name, cad: writeCad(dirs, `${name}/Part.FCStd`), fingerprint: 'ab'.repeat(32), out: `${dirs.dataDir}/${name}-00000000` };
}

describe('export queue with a process started ahead', () => {
  it('hands the job to the waiting process and starts the next one afterwards', async () => {
    const q = makeQueue(true);
    q.prewarm();
    expect(q.hasWarmProcess).toBe(true);
    q.prewarm();

    const first = job('warm-one');
    expect(await q.run(first)).toEqual({ ok: true, warnings: [] });
    expect(JSON.parse(readFileSync(`${first.out}/model.json`, 'utf8')).id).toBe(first.id);
    expect(readFileSync(`${logsDir(dirs.dataDir)}/${first.id}.log`, 'utf8')).toContain(`job ${first.id}`);
    expect(q.started).toBe(1);

    // The next process is started when the export ends, and takes the next job.
    await waitFor(() => q.hasWarmProcess);
    const second = job('warm-two');
    expect(await q.run(second)).toEqual({ ok: true, warnings: [] });
    expect(existsSync(`${second.out}/model.glb`)).toBe(true);
    expect(q.started).toBe(2);
  });

  it('starts no process ahead unless asked to, or when built without it', async () => {
    const asked = makeQueue(true);
    expect(asked.hasWarmProcess).toBe(false);
    expect(await asked.run(job('cold-one'))).toEqual({ ok: true, warnings: [] });
    expect(asked.hasWarmProcess).toBe(false);

    const without = makeQueue(false);
    without.prewarm();
    expect(without.hasWarmProcess).toBe(false);
    expect(await without.run(job('cold-two'))).toEqual({ ok: true, warnings: [] });
  });

  it('exports the usual way when the waiting process has died', async () => {
    // `--wait` fails at once for this command; `--job` works.
    const q = makeQueue(true, [...fakeExporterCommand(), '--die-when-waiting']);
    q.prewarm();
    await waitFor(() => !q.hasWarmProcess);
    expect(await q.run(job('died-one'))).toEqual({ ok: true, warnings: [] });
  });

  it('close stops the waiting process', async () => {
    const q = makeQueue(true);
    q.prewarm();
    expect(q.hasWarmProcess).toBe(true);
    q.close();
    expect(q.hasWarmProcess).toBe(false);
    q.prewarm();
    expect(q.hasWarmProcess).toBe(false);
  });
});
