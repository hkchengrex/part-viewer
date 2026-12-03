import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { splitCommandLine } from '../shared/config';
import type { ExportJob, Model } from '../shared/types';
import { FAKE_EXPORTER_ENV, fakeExporterCommand, fakeExporterCommandLine } from './fake-exporter';
import { makeTempDir, readExporterVersion } from './lib/node';
import { validateModelDir } from './validate-model';

const tmp = makeTempDir('fake-exporter');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function makeJob(name: string): { jobPath: string; job: ExportJob } {
  const cad = join(tmp, `${name}.FCStd`);
  writeFileSync(cad, 'not really a CAD file');
  const job: ExportJob = {
    id: `${name}-0123abcd`,
    title: `${name} tïtle`,
    cad,
    fingerprint: 'f'.repeat(64),
    out: join(tmp, 'data', `${name}-0123abcd`),
  };
  const jobPath = join(tmp, `${name}.job.json`);
  writeFileSync(jobPath, JSON.stringify(job));
  return { jobPath, job };
}

function run(jobPath: string, env: Record<string, string> = {}) {
  // Run the exact command line the server would get through PART_VIEWER_EXPORTER, from another folder.
  const [cmd, ...args] = splitCommandLine(fakeExporterCommandLine());
  const r = spawnSync(cmd, [...args, '--job', jobPath], { cwd: tmp, encoding: 'utf8', env: { ...process.env, ...env } });
  const lines = r.stdout.trim().split('\n');
  return { status: r.status, last: JSON.parse(lines[lines.length - 1]) as Record<string, unknown>, stdout: r.stdout, stderr: r.stderr };
}

describe('fake exporter', () => {
  it('writes a valid copy of fixture-two-boxes with the job fields and prints the ok line', () => {
    const { jobPath, job } = makeJob('ok');
    const r = run(jobPath);
    expect(r.status).toBe(0);
    expect(r.last).toMatchObject({ status: 'ok', id: job.id, parts: 2, triangles: 24, warnings: [] });
    expect(r.stdout).toMatch(/^[\x00-\x7f]*$/);
    const model = JSON.parse(readFileSync(join(job.out, 'model.json'), 'utf8')) as Model;
    expect(model).toMatchObject({
      id: job.id,
      title: job.title,
      fingerprint: job.fingerprint,
      exporter_version: readExporterVersion(),
      assembly: null,
      kind: 'cad',
    });
    expect(validateModelDir(job.out)).toEqual([]);
    expect(readdirSync(job.out).sort()).toEqual(['model.glb', 'model.json']);
  });

  it('honours the forced failure, writes nothing, prints an ASCII error line and exits 1', () => {
    const { jobPath, job } = makeJob('fail');
    const r = run(jobPath, { [FAKE_EXPORTER_ENV.fail]: 'Shape is broken: Körper' });
    expect(r.status).toBe(1);
    expect(r.last).toEqual({ status: 'error', message: 'Shape is broken: Körper' });
    expect(r.stdout).toContain('K\\u00f6rper');
    expect(existsSync(job.out)).toBe(false);
  });

  it('honours the delay and counts runs', () => {
    const { jobPath } = makeJob('slow');
    const count = join(tmp, 'count.txt');
    const started = Date.now();
    const r = run(jobPath, { [FAKE_EXPORTER_ENV.delayMs]: '400', [FAKE_EXPORTER_ENV.countFile]: count });
    expect(r.status).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    run(jobPath, { [FAKE_EXPORTER_ENV.countFile]: count });
    expect(readFileSync(count, 'utf8').trim().split('\n')).toEqual(['slow-0123abcd', 'slow-0123abcd']);
  });

  it('fails when the CAD file is missing', () => {
    const { jobPath, job } = makeJob('gone');
    rmSync(job.cad);
    const r = run(jobPath);
    expect(r.status).toBe(1);
    expect(r.last).toEqual({ status: 'error', message: 'CAD file not found.' });
  });

  it('exposes the command as an argument array', () => {
    const cmd = fakeExporterCommand();
    expect(cmd[1]).toBe('--import');
    expect(cmd[3]).toMatch(/scripts\/fake-exporter\.ts$/);
  });
});
