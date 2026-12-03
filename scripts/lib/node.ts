// Node-side helpers shared by the kit's scripts, the server and tests.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE_NAME, resolveConfig } from '../../shared/config';
import type { PartViewerConfig } from '../../shared/config';

/** The repository root (the folder holding package.json), with `/` separators. */
export const REPO_ROOT: string = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');

export const FIXTURES_DIR = `${REPO_ROOT}/fixtures`;

/** Reads part_viewer.config.json from the root (when present) and applies the environment. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, root: string = REPO_ROOT): PartViewerConfig {
  const file = join(root, CONFIG_FILE_NAME);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  return resolveConfig({ root, fileText: text, env });
}

/** Where the running server writes its process id, for `npm run stop`. */
export function serverPidFile(config: PartViewerConfig): string {
  return join(config.dataDir, '_server.pid');
}

/** The current exporter version from exporter/version.json. */
export function readExporterVersion(root: string = REPO_ROOT): number {
  const data = JSON.parse(readFileSync(join(root, 'exporter', 'version.json'), 'utf8').replace(/^﻿/, '')) as {
    exporter_version?: unknown;
  };
  if (typeof data.exporter_version !== 'number' || !Number.isInteger(data.exporter_version)) {
    throw new Error('exporter/version.json has no integer exporter_version.');
  }
  return data.exporter_version;
}

/** A fresh temporary folder under <root>/test-results/tmp (gitignored), for tests. */
export function makeTempDir(prefix: string): string {
  const base = join(REPO_ROOT, 'test-results', 'tmp');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `${prefix}-`)).replace(/\\/g, '/');
}

/** True when the module with this `import.meta.url` is the script Node was started with. */
export function isMainModule(importMetaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\.(ts|js|mjs)$/, '').toLowerCase();
  return norm(fileURLToPath(importMetaUrl)) === norm(entry);
}

/** Writes a file through a temporary file in the same folder and an atomic rename. */
export function writeFileAtomic(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
