import { describe, expect, it, vi } from 'vitest';
import { Animations, easeInOutCubic } from './animation';

describe('easeInOutCubic', () => {
  it('runs from 0 to 1 through 0.5, monotonically', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = easeInOutCubic(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('Animations', () => {
  it('starts at t = 0 on its first frame, ends at exactly 1 and resolves', async () => {
    const wake = vi.fn();
    const a = new Animations(wake);
    const values: number[] = [];
    const done = a.start(100, (t) => values.push(t));
    expect(wake).toHaveBeenCalledTimes(1);
    expect(a.active).toBe(true);
    a.step(1000);
    a.step(1050);
    a.step(1100);
    await done;
    expect(values[0]).toBe(0);
    expect(values[1]).toBeCloseTo(0.5);
    expect(values.at(-1)).toBe(1);
    expect(a.active).toBe(false);
    a.step(1200);
    expect(values).toHaveLength(3);
  });

  it('a zero duration ends on its first frame', async () => {
    const a = new Animations(() => {});
    const values: number[] = [];
    const done = a.start(0, (t) => values.push(t));
    a.step(5);
    await done;
    expect(values).toEqual([1]);
  });

  it('runs animations side by side; aborting one leaves the other', async () => {
    const a = new Animations(() => {});
    const ctrl = new AbortController();
    const x: number[] = [];
    const y: number[] = [];
    const px = a.start(100, (t) => x.push(t), ctrl.signal);
    const py = a.start(100, (t) => y.push(t));
    a.step(0);
    ctrl.abort();
    a.step(100);
    await expect(px).rejects.toMatchObject({ name: 'AbortError' });
    await py;
    expect(x).toEqual([0]);
    expect(y).toEqual([0, 1]);
  });

  it('an already aborted signal rejects at once and never calls onUpdate', async () => {
    const a = new Animations(() => {});
    const ctrl = new AbortController();
    ctrl.abort();
    const fn = vi.fn();
    await expect(a.start(100, fn, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    a.step(0);
    expect(fn).not.toHaveBeenCalled();
    expect(a.active).toBe(false);
  });

  it('abortAll rejects everything with AbortError', async () => {
    const a = new Animations(() => {});
    const fn = vi.fn();
    const p1 = a.start(100, fn);
    const p2 = a.start(200, fn);
    a.abortAll();
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    a.step(0);
    expect(fn).not.toHaveBeenCalled();
  });

  it('an error thrown by onUpdate rejects that animation only', async () => {
    const a = new Animations(() => {});
    const bad = a.start(100, () => {
      throw new Error('boom');
    });
    const good = a.start(100, () => {});
    a.step(0);
    a.step(100);
    await expect(bad).rejects.toThrow('boom');
    await good;
  });
});
