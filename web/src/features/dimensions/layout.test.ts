import { describe, expect, it } from 'vitest';
import { DEFAULT_GRID, declutterLabels, declutterRects, gridLayout, gridSteps, labelSize, placeDimensions, steps } from './layout';
import type { BoxLike, Vec3 } from './layout';

const iso = { back: norm([1, -1, 1]), right: norm([1, 1, 0]) };
const front = { back: [0, -1, 0] as Vec3, right: [1, 0, 0] as Vec3 };
const top = { back: norm([0, -1e-4, 1]), right: [1, 0, 0] as Vec3 };

function norm(v: Vec3): Vec3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

const twoBoxes: BoxLike = { min: [0, 0, 0], max: [40, 30, 15] };

describe('gridSteps', () => {
  it('1 and 10 mm under 50 mm, 10 and 50 mm from 50 mm', () => {
    expect(gridSteps(0)).toEqual({ minor: 1, major: 10 });
    expect(gridSteps(49.9)).toEqual({ minor: 1, major: 10 });
    expect(gridSteps(50)).toEqual({ minor: 10, major: 50 });
    expect(gridSteps(88)).toEqual({ minor: 10, major: 50 });
    expect(gridSteps(600)).toEqual({ minor: 10, major: 50 });
  });
});

describe('gridLayout', () => {
  it('covers the model plus a margin, snapped outward to major lines, at the lowest point', () => {
    const g = gridLayout({ min: [0, 0, -3], max: [40, 30, 15] });
    expect(g).toEqual({ minX: -10, maxX: 50, minY: -10, maxY: 40, z: -3, minor: 1, major: 10 });
    const big = gridLayout({ min: [0, 0, 0], max: [63.6, 12, 88] });
    expect(big).toMatchObject({ minX: -50, maxX: 100, minY: -50, maxY: 50, z: 0, minor: 10, major: 50 });
  });

  it('the default grid is 200 mm at z = 0', () => {
    expect(DEFAULT_GRID).toEqual({ minX: -100, maxX: 100, minY: -100, maxY: 100, z: 0, minor: 10, major: 50 });
  });

  it('steps include both ends on the step', () => {
    expect(steps(-10, 50, 10)).toEqual([-10, 0, 10, 20, 30, 40, 50]);
    expect(steps(-1, 2.5, 1)).toEqual([-1, 0, 1, 2]);
  });
});

describe('placeDimensions', () => {
  it('measures the three extents', () => {
    const d = placeDimensions(twoBoxes, iso, 2);
    expect(d.map((x) => [x.axis, x.length])).toEqual([
      ['x', 40],
      ['y', 30],
      ['z', 15],
    ]);
  });

  it('iso: X and Y on the bottom, on the sides facing the camera, just outside; Z at the right silhouette', () => {
    const [x, y, z] = placeDimensions(twoBoxes, iso, 2);
    expect(x.start).toEqual([0, -2, 0]);
    expect(x.end).toEqual([40, -2, 0]);
    expect(x.out).toEqual([0, -1, 0]);
    expect(y.start).toEqual([42, 0, 0]);
    expect(y.end).toEqual([42, 30, 0]);
    expect(y.out).toEqual([1, 0, 0]);
    // Rightmost vertical edge seen from (+x, -y): (40, 30); offset to the right.
    expect(z.start).toEqual([42, 30, 0]);
    expect(z.end).toEqual([42, 30, 15]);
    expect(x.label).toEqual([20, -2, 0]);
    expect(z.label).toEqual([42, 30, 7.5]);
    for (const d of [x, y, z]) expect(d.visible).toBe(true);
  });

  it('a view from the back puts X on the far side', () => {
    const [x, y] = placeDimensions(twoBoxes, { back: norm([-1, 1, 1]), right: norm([-1, -1, 0]) }, 2);
    expect(x.start[1]).toBe(32);
    expect(y.start[0]).toBe(-2);
  });

  it('front view: the Y line, seen end on, is hidden; the Z line stands at the right edge, the back one', () => {
    const [x, y, z] = placeDimensions(twoBoxes, front, 2);
    expect(x.visible).toBe(true);
    expect(y.visible).toBe(false);
    expect(z.start).toEqual([42, 30, 0]);
  });

  it('top view: the Z line is hidden', () => {
    const [, , z] = placeDimensions(twoBoxes, top, 2);
    expect(z.visible).toBe(false);
  });

  it('follows a moved box', () => {
    const [x, , z] = placeDimensions({ min: [0, 0, -20], max: [40, 30, 40] }, iso, 2);
    expect(z.length).toBe(60);
    expect(x.start[2]).toBe(-20);
  });
});

describe('declutterLabels', () => {
  it('hides grid labels in one row with the dimension labels where they would overlap (grid seen almost edge-on)', () => {
    // The row seen near ground level: "100", "56 mm", "50", "0", "130 mm" all at y = 300.
    const dims = [
      { x: 230, y: 300, text: '56 mm' },
      { x: 420, y: 301, text: '130 mm' },
    ];
    const grid = [
      { x: 200, y: 300, text: '100' },
      { x: 330, y: 300, text: '50' },
      { x: 380, y: 300, text: '0' },
      { x: 600, y: 300, text: '-50' },
    ];
    expect(declutterLabels(dims, grid)).toEqual([false, true, false, true]);
  });

  it('hides a grid label that would overlap a grid label kept before it; keeps labels apart from each other', () => {
    const grid = [
      { x: 100, y: 100, text: '0' },
      { x: 115, y: 104, text: '10' },
      { x: 160, y: 100, text: '20' },
      { x: 100, y: 140, text: '30' },
    ];
    expect(declutterLabels([], grid)).toEqual([true, false, true, true]);
  });

  it('estimates a wider box for longer text', () => {
    expect(labelSize('130 mm').w).toBeGreaterThan(labelSize('0').w);
  });
});

describe('declutterRects', () => {
  it('hides grid labels under labels of other features (reference names, ruler ticks); keeps the others', () => {
    // A reference object's name "Credit card" over the grid number "100"; a ruler tick "150" next to "200".
    const foreign = [
      { x: 100, y: 200, width: 80, height: 20 },
      { x: 300, y: 260, width: 30, height: 20 },
    ];
    const grid = [
      { x: 150, y: 202, width: 30, height: 20 }, // under "Credit card"
      { x: 320, y: 262, width: 30, height: 20 }, // on the ruler tick
      { x: 400, y: 262, width: 30, height: 20 }, // clear
      null, // behind the camera
    ];
    expect(declutterRects(foreign, grid)).toEqual([false, false, true, true]);
  });

  it('is a pure function of the boxes: the same input gives the same answer (no toggling while nothing moves)', () => {
    const foreign = [{ x: 0, y: 0, width: 50, height: 20 }];
    const grid = [
      { x: 40, y: 5, width: 30, height: 20 },
      { x: 60, y: 5, width: 30, height: 20 },
      { x: 120, y: 5, width: 30, height: 20 },
    ];
    const first = declutterRects(foreign, grid);
    for (let i = 0; i < 10; i++) expect(declutterRects(foreign, grid)).toEqual(first);
    expect(first).toEqual([false, true, true]);
  });
});
