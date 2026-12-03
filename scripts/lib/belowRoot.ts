// Ignore rules for the root config files (playwright, vite, vitest) that match only folders BELOW the
// repository root. A glob such as `**/.worktrees/**` is matched against absolute paths by some tools,
// so it also matches every file when the repository itself lives in `.../.worktrees/<agent>/`.

import { resolve, sep } from 'node:path';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A RegExp that matches an absolute path inside one of `dirs` (names relative to `root`), with either
 * path separator, and nothing else. For Playwright's `testIgnore`.
 */
export function belowRootPattern(root: string, dirs: string[]): RegExp {
  const base = resolve(root).replace(/[\\/]+$/, '');
  const prefix = base
    .split(/[\\/]/)
    .map(escapeRegExp)
    .join('[\\\\/]');
  const names = dirs.map((d) => d.split(/[\\/]/).map(escapeRegExp).join('[\\\\/]')).join('|');
  return new RegExp(`^${prefix}[\\\\/](?:${names})(?:[\\\\/]|$)`, process.platform === 'win32' ? 'i' : '');
}

/** A predicate on absolute (or root-relative) paths: true when the path is inside one of `dirs` below `root`. For file watchers. */
export function belowRoot(root: string, dirs: string[]): (path: string) => boolean {
  const re = belowRootPattern(root, dirs);
  const base = resolve(root);
  return (path: string) => re.test(resolve(base, path.split('/').join(sep)));
}
