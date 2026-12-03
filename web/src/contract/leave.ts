// Leave guards (contracts section 10): a feature that holds unsaved work can ask to be consulted
// before the open model is closed or replaced. The registry is shared by the whole page, like the
// shortcut registry; it holds no reference to the core store or the viewport.

/** Answers whether the open model may be left: `true` to go on, `false` to stay. May show its own dialog. */
export type LeaveGuard = () => boolean | Promise<boolean>;

const guards = new Set<LeaveGuard>();
let pending: Promise<boolean> | null = null;

/** Registers a guard and returns the function that removes it. */
export function registerLeaveGuard(guard: LeaveGuard): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

/**
 * Asks every registered guard, in registration order, whether the open model may be closed or
 * replaced. Resolves `false` at the first guard that refuses (the rest are not asked), `true` when
 * all agree or none is registered. A guard that throws counts as agreeing, so a broken guard cannot
 * trap the user. A call made while another is still waiting shares its answer.
 */
export function confirmLeave(): Promise<boolean> {
  if (pending) return pending;
  const run = (async () => {
    for (const guard of [...guards]) {
      let ok = true;
      try {
        ok = await guard();
      } catch {
        ok = true;
      }
      if (!ok) return false;
    }
    return true;
  })();
  pending = run.finally(() => {
    pending = null;
  });
  return pending;
}

/** Removes every guard. For tests. */
export function clearLeaveGuards(): void {
  guards.clear();
  pending = null;
}
