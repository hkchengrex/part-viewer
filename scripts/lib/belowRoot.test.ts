import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { belowRoot, belowRootPattern } from './belowRoot';
import config from '../../playwright.config';

// A repository checked out as a worktree: `.worktrees` is ABOVE the config folder.
const worktreeRoot = resolve('/work/repo/.worktrees/agent-a/part_viewer');
const spec = join(worktreeRoot, 'web', 'e2e', 'conformance.spec.ts');

describe('belowRootPattern', () => {
  it('does not match a path that has .worktrees above the root', () => {
    const re = belowRootPattern(worktreeRoot, ['.worktrees', 'node_modules']);
    expect(re.test(spec)).toBe(false);
    expect(re.test(spec.replace(/\\/g, '/'))).toBe(false);
  });

  it('matches the named folders directly below the root, with either separator', () => {
    const re = belowRootPattern(worktreeRoot, ['.worktrees', 'node_modules']);
    expect(re.test(join(worktreeRoot, '.worktrees', 'b', 'web', 'e2e', 'x.spec.ts'))).toBe(true);
    expect(re.test(join(worktreeRoot, 'node_modules', 'p', 'x.spec.ts').replace(/\\/g, '/'))).toBe(true);
    expect(re.test(join(worktreeRoot, '.worktreesX', 'x.spec.ts'))).toBe(false);
    expect(re.test(join(worktreeRoot, 'web', '.worktrees', 'x.spec.ts'))).toBe(false);
  });

  it('belowRoot accepts absolute and relative paths', () => {
    const ignored = belowRoot(worktreeRoot, ['data', 'test-results']);
    expect(ignored(join(worktreeRoot, 'data', 'm', 'model.glb'))).toBe(true);
    expect(ignored('test-results/a.png')).toBe(true);
    expect(ignored(join(worktreeRoot, 'web', 'src', 'data', 'x.ts'))).toBe(false);
    expect(ignored(spec)).toBe(false);
  });
});

describe('playwright.config testIgnore', () => {
  it('has no pattern that matches a spec of a repository inside .worktrees', () => {
    const patterns = ([] as (string | RegExp)[]).concat(config.testIgnore ?? []);
    for (const p of patterns) {
      expect(typeof p, `string globs are matched against absolute paths: ${String(p)}`).not.toBe('string');
      // Simulate the same config in a worktree: the pattern is built from the config's own folder.
      const re = p as RegExp;
      expect(re.test(join(resolve(import.meta.dirname, '../..'), 'web', 'e2e', 'conformance.spec.ts'))).toBe(false);
    }
    expect(config.testDir).toBe('web/e2e');
  });
});
