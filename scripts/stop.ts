// `npm run stop`: stops the part viewer server on the configured port. The server started by
// `npm run open` runs in the background, so there is no terminal to end it from.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { loadConfig, serverPidFile } from './lib/node';

async function healthy(base: string): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

const config = loadConfig();
const base = `http://127.0.0.1:${config.port}`;
const pidFile = serverPidFile(config);

if (!(await healthy(base))) {
  rmSync(pidFile, { force: true });
  console.log(`No part viewer server is running on port ${config.port}.`);
  process.exit(0);
}
const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8').trim()) : Number.NaN;
if (!Number.isInteger(pid) || pid <= 0) {
  console.error(`A server answers on port ${config.port}, but it left no process id in ${pidFile}. End its node process yourself.`);
  process.exit(1);
}
try {
  process.kill(pid);
} catch (e) {
  console.error(`Could not stop process ${pid}: ${(e as Error).message}`);
  process.exit(1);
}
for (let i = 0; i < 50 && (await healthy(base)); i++) await new Promise((r) => setTimeout(r, 100));
if (await healthy(base)) {
  console.error(`Process ${pid} was ended, but a server still answers on port ${config.port}.`);
  process.exit(1);
}
rmSync(pidFile, { force: true });
console.log('Part viewer server stopped.');
