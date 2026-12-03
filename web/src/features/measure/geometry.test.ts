import { describe, expect, it } from 'vitest';
import { angleAt, circleFrom3Points, components, distance, pointPlaneDistance, snapToVertex } from './geometry';

describe('distance', () => {
  it('measures straight distances', () => {
    expect(distance([0, 0, 0], [40, 0, 0])).toBe(40);
    expect(distance([0, 0, 0], [40, 30, 0])).toBe(50);
    expect(distance([1, 2, 3], [1, 2, 3])).toBe(0);
    expect(distance([1, 1, 1], [4, 5, 13])).toBe(13);
  });

  it('gives absolute components', () => {
    expect(components([40, 30, 0], [0, 0, 5])).toEqual([40, 30, 5]);
  });
});

describe('pointPlaneDistance', () => {
  it('measures along the normal, whatever its length or sign', () => {
    expect(pointPlaneDistance([0, 0, 0], [0, 0, -1], [10, 5, 15])).toEqual({ distance: 15, foot: [10, 5, 0] });
    expect(pointPlaneDistance([0, 0, 0], [0, 0, 3], [10, 5, 15]).distance).toBe(15);
    expect(pointPlaneDistance([2, 0, 0], [1, 0, 0], [-3, 7, 1])).toEqual({ distance: 5, foot: [2, 7, 1] });
  });

  it('is zero on the plane', () => {
    expect(pointPlaneDistance([0, 0, 10], [0, 0, 1], [33, -4, 10]).distance).toBe(0);
  });

  it('rejects a zero normal', () => {
    expect(() => pointPlaneDistance([0, 0, 0], [0, 0, 0], [1, 1, 1])).toThrow();
  });
});

describe('circleFrom3Points', () => {
  it('finds a circle in the XY plane', () => {
    const c = circleFrom3Points([5, 0, 2], [0, 5, 2], [-5, 0, 2])!;
    expect(c.center[0]).toBeCloseTo(0, 12);
    expect(c.center[1]).toBeCloseTo(0, 12);
    expect(c.center[2]).toBeCloseTo(2, 12);
    expect(c.radius).toBeCloseTo(5, 12);
    expect(c.normal).toEqual([0, 0, 1]);
  });

  it('finds the coin rim: diameter 24.26', () => {
    const r = 12.13;
    const at = (deg: number): [number, number, number] => [100 + r * Math.cos((deg * Math.PI) / 180), 20 + r * Math.sin((deg * Math.PI) / 180), 1.75];
    const c = circleFrom3Points(at(10), at(130), at(250))!;
    expect(c.radius * 2).toBeCloseTo(24.26, 10);
    expect(c.center[0]).toBeCloseTo(100, 10);
    expect(c.center[1]).toBeCloseTo(20, 10);
  });

  it('works in a tilted plane', () => {
    const c = circleFrom3Points([1, 0, 0], [0, 1, 0], [0, 0, 1])!;
    const third = 1 / 3;
    expect(c.center.map((v) => +v.toFixed(12))).toEqual([third, third, third].map((v) => +v.toFixed(12)));
    expect(c.radius).toBeCloseTo(Math.sqrt(2 / 3), 12);
  });

  it('rejects collinear and coincident points', () => {
    expect(circleFrom3Points([0, 0, 0], [1, 1, 1], [2, 2, 2])).toBeNull();
    expect(circleFrom3Points([0, 0, 0], [10, 0, 0], [20, 1e-9, 0])).toBeNull();
    expect(circleFrom3Points([3, 3, 3], [3, 3, 3], [3, 3, 3])).toBeNull();
    expect(circleFrom3Points([0, 0, 0], [0, 0, 0], [1, 0, 0])).toBeNull();
  });
});

describe('angleAt', () => {
  it('measures the angle at the middle point', () => {
    expect(angleAt([0, 0, 0], [40, 0, 0], [40, 30, 0])).toBeCloseTo(90, 12);
    expect(angleAt([1, 0, 0], [0, 0, 0], [1, 1, 0])).toBeCloseTo(45, 12);
    expect(angleAt([1, 0, 0], [0, 0, 0], [-1, 0, 0])).toBeCloseTo(180, 12);
    expect(angleAt([1, 0, 0], [0, 0, 0], [2, 0, 0])).toBe(0);
    expect(angleAt([0, 0, 0], [40, 0, 0], [0, 30, 0])).toBeCloseTo(36.86989764584402, 10);
  });

  it('returns null for a zero-length arm', () => {
    expect(angleAt([0, 0, 0], [0, 0, 0], [1, 0, 0])).toBeNull();
  });
});

describe('snapToVertex', () => {
  const tri = [
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 150, y: 180 },
  ];
  it('snaps to the nearest vertex within 10 px', () => {
    expect(snapToVertex({ x: 106, y: 104 }, tri)).toBe(0);
    expect(snapToVertex({ x: 192, y: 100 }, tri)).toBe(1);
    expect(snapToVertex({ x: 150, y: 170 }, tri)).toBe(2);
  });
  it('does not snap beyond 10 px', () => {
    expect(snapToVertex({ x: 111, y: 100 }, tri)).toBeNull();
    expect(snapToVertex({ x: 150, y: 120 }, tri)).toBeNull();
  });
  it('picks the nearer of two close vertices', () => {
    expect(snapToVertex({ x: 5, y: 0 }, [{ x: 0, y: 0 }, { x: 8, y: 0 }])).toBe(1);
  });
  it('honours another threshold', () => {
    expect(snapToVertex({ x: 120, y: 100 }, tri, 25)).toBe(0);
  });
});
