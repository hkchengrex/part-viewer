import { describe, expect, it } from 'vitest';
import { formatDeg, formatMm, formatNumber, formatSize } from './format';
import { PALETTE, REFERENCE_OPACITY, colorForIndex, hexToNumber } from './palette';

describe('format', () => {
  it('formatMm: one decimal by default, trailing zeros dropped', () => {
    expect(formatMm(40)).toBe('40 mm');
    expect(formatMm(12.5)).toBe('12.5 mm');
    expect(formatMm(24.26, 2)).toBe('24.26 mm');
    expect(formatMm(40.04)).toBe('40 mm');
    expect(formatMm(12.46)).toBe('12.5 mm');
    expect(formatMm(24.255, 2)).toBe('24.26 mm');
    expect(formatMm(24.2, 2)).toBe('24.2 mm');
    expect(formatMm(-0.04)).toBe('0 mm');
    expect(formatMm(-3.25)).toBe('-3.3 mm');
  });

  it('formatDeg: one decimal, trailing zero dropped', () => {
    expect(formatDeg(90)).toBe('90°');
    expect(formatDeg(22.5)).toBe('22.5°');
    expect(formatDeg(22.04)).toBe('22°');
  });

  it('formatSize: x by y by z with one decimal', () => {
    expect(formatSize({ min: [0, 0, 0], max: [40, 30, 15] })).toBe('40 x 30 x 15 mm');
    expect(formatSize({ min: { x: 1, y: 1, z: 1 }, max: { x: 13.55, y: 2, z: 89 } })).toBe('12.6 x 1 x 88 mm');
  });

  it('formatNumber with zero decimals', () => {
    expect(formatNumber(10.6, 0)).toBe('11');
  });
});

describe('palette', () => {
  it('has 12 distinct fixed colours, used in order', () => {
    expect(PALETTE).toHaveLength(12);
    expect(new Set(PALETTE).size).toBe(12);
    for (let i = 0; i < 12; i++) expect(colorForIndex(i)).toBe(PALETTE[i]);
  });

  it('continues by the golden angle beyond 12, deterministically and distinctly', () => {
    const more = Array.from({ length: 40 }, (_, i) => colorForIndex(12 + i));
    for (const c of more) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(more).size).toBe(40);
    expect(colorForIndex(20)).toBe(colorForIndex(20));
  });

  it('palette colours have medium lightness (readable on a light background)', () => {
    for (const hex of PALETTE) {
      const n = hexToNumber(hex);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
      const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
      expect(l).toBeGreaterThan(0.3);
      expect(l).toBeLessThan(0.7);
    }
    expect(REFERENCE_OPACITY).toBe(0.35);
  });
});
