// Runs a Python script under the configured FreeCAD interpreter (part_viewer.config.json,
// `freecadPython`), passing the remaining arguments through. Used by `npm run test:exporter`
// and `npm run corpus`. Exits with the script's exit code.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { REPO_ROOT, loadConfig } from './lib/node';

const [script, ...args] = process.argv.slice(2);
if (!script) {
  console.error('Usage: tsx scripts/run-freecad.ts <script.py> [args...]');
  process.exit(2);
}
const config = loadConfig();
if (!existsSync(config.freecadPython)) {
  console.error(`FreeCAD's Python interpreter was not found. Set "freecadPython" in part_viewer.config.json.`);
  process.exit(1);
}
const scriptPath = isAbsolute(script) ? script : join(REPO_ROOT, script);
if (!existsSync(scriptPath)) {
  console.error(`Script not found: ${script}`);
  process.exit(1);
}
const child = spawn(config.freecadPython, [scriptPath, ...args], {
  cwd: REPO_ROOT,
  stdio: 'inherit',
  env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
});
child.on('error', (e) => {
  console.error(`Could not start FreeCAD's Python: ${e.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
