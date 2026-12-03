import { describe, expect, it } from 'vitest';
import { scaleBarLength } from './scaleBar';

describe('scaleBarLength', () => {
  it('picks the longest 1, 2 or 5 times a power of ten that fits', () => {
    expect(scaleBarLength(0.1, 120)).toBe(10); // 12 mm available
    expect(scaleBarLength(0.2, 120)).toBe(20); // 24 mm
    expect(scaleBarLength(0.5, 120)).toBe(50); // 60 mm
    expect(scaleBarLength(1, 120)).toBe(100);
    expect(scaleBarLength(0.3, 120)).toBe(20); // 36 mm
    expect(scaleBarLength(0.45, 120)).toBe(50); // 54 mm
    expect(scaleBarLength(0.4, 120)).toBe(20); // 48 mm
    expect(scaleBarLength(3, 120)).toBe(200); // 360 mm
    expect(scaleBarLength(0.01, 120)).toBe(1); // 1.2 mm
    expect(scaleBarLength(0.003, 120)).toBe(0.2); // 0.36 mm
    expect(scaleBarLength(0.0004, 100)).toBe(0.02); // 0.04 mm
  });

  it('accepts an exact fit', () => {
    expect(scaleBarLength(0.1, 100)).toBe(10);
    expect(scaleBarLength(0.05, 100)).toBe(5);
    expect(scaleBarLength(0.02, 100)).toBe(2);
  });

  it('never exceeds the available pixels', () => {
    for (let mpp = 0.001; mpp < 50; mpp *= 1.37) {
      const len = scaleBarLength(mpp, 120)!;
      expect(len / mpp).toBeLessThanOrEqual(120 + 1e-6);
      expect(len / mpp).toBeGreaterThan(120 / 2.5 - 1e-6);
    }
  });

  it('rejects unusable scales', () => {
    expect(scaleBarLength(0, 120)).toBeNull();
    expect(scaleBarLength(-1, 120)).toBeNull();
    expect(scaleBarLength(Number.NaN, 120)).toBeNull();
    expect(scaleBarLength(0.1, 0)).toBeNull();
  });
});
