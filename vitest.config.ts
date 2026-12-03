import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

// Unit tests sit next to the code as *.test.ts(x). They run in Node; a test that needs a DOM
// starts with the comment `// @vitest-environment jsdom`.
export default defineConfig({
  root,
  plugins: [react()],
  resolve: {
    alias: { '@shared': resolve(root, 'shared') },
  },
  test: {
    include: [
      'shared/**/*.test.ts',
      'server/**/*.test.ts',
      'scripts/**/*.test.ts',
      'web/src/**/*.test.{ts,tsx}',
      'web/e2e/support/**/*.test.ts',
    ],
    // Globs relative to `root`; `.worktrees` is written root-relative so that it can never match a
    // folder above the root (a checkout inside `.../.worktrees/<agent>/`).
    exclude: ['**/node_modules/**', '.worktrees/**', 'web/dist/**', 'test-results/**', 'data/**'],
    environment: 'node',
    testTimeout: 20000,
  },
});
