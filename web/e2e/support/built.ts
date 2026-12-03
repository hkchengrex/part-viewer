// The files the real-server tests open. They are built by build_test_model.py when the `server`
// project starts (the `server-setup` project in playwright.config.ts); nothing here is committed.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers';

export const BUILT_DIR = join(REPO_ROOT, 'test-results', 'e2e-built');

export interface BuiltFiles {
  /** Absolute path of the FreeCAD document, with forward slashes. */
  cad: string;
  /** Ids of the parts the document shows. */
  parts: string[];
  /** The part whose label is long enough to be cut with an ellipsis. */
  longLabelPart: string;
  /** Absolute paths of the loose STL files. */
  stl: string[];
}

export function builtFiles(): BuiltFiles {
  const manifest = join(BUILT_DIR, 'manifest.json');
  if (!existsSync(manifest)) throw new Error('The test files are not built. Run these tests through the "server" project (npm run e2e:server).');
  const m = JSON.parse(readFileSync(manifest, 'utf8')) as { cad: string; parts: string[]; long_label_part: string; stl: string[] };
  return {
    cad: join(BUILT_DIR, m.cad).replace(/\\/g, '/'),
    parts: m.parts,
    longLabelPart: m.long_label_part,
    stl: m.stl.map((name) => join(BUILT_DIR, name)),
  };
}
