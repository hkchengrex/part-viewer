// Runs once before the `server` project: builds the files its tests open (support/built.ts).

import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BUILT_DIR } from './support/built';
import { REPO_ROOT } from './support/helpers';

test('build the test files with FreeCAD', () => {
  test.setTimeout(120_000);
  rmSync(BUILT_DIR, { recursive: true, force: true });
  const tsx = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  execFileSync(process.execPath, [tsx, 'scripts/run-freecad.ts', 'web/e2e/support/build_test_model.py', BUILT_DIR], { cwd: REPO_ROOT, stdio: 'pipe' });
  expect(existsSync(join(BUILT_DIR, 'manifest.json'))).toBe(true);
});
