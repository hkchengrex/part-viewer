import { afterEach, describe, expect, it } from 'vitest';
import { clearLeaveGuards, confirmLeave, registerLeaveGuard } from './leave';

afterEach(() => clearLeaveGuards());

describe('leave guards', () => {
  it('agrees when no guard is registered', async () => {
    expect(await confirmLeave()).toBe(true);
  });

  it('asks guards in order and stops at the first refusal', async () => {
    const asked: string[] = [];
    registerLeaveGuard(() => (asked.push('a'), true));
    registerLeaveGuard(async () => (asked.push('b'), false));
    registerLeaveGuard(() => (asked.push('c'), true));
    expect(await confirmLeave()).toBe(false);
    expect(asked).toEqual(['a', 'b']);
  });

  it('a removed guard is not asked; a throwing guard agrees', async () => {
    const remove = registerLeaveGuard(() => false);
    registerLeaveGuard(() => {
      throw new Error('broken');
    });
    remove();
    expect(await confirmLeave()).toBe(true);
  });

  it('calls made while a guard is waiting share one answer', async () => {
    let asked = 0;
    let answer: (ok: boolean) => void = () => {};
    registerLeaveGuard(() => {
      asked += 1;
      return new Promise<boolean>((resolve) => (answer = resolve));
    });
    const first = confirmLeave();
    const second = confirmLeave();
    await Promise.resolve();
    answer(false);
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(asked).toBe(1);
    // The next call asks again.
    const third = confirmLeave();
    await Promise.resolve();
    answer(true);
    expect(await third).toBe(true);
    expect(asked).toBe(2);
  });
});
