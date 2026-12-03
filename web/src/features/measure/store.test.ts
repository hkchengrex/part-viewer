import { describe, expect, it } from 'vitest';
import { COLLINEAR_NOTICE, buildMeasurement, createMeasureStore } from './store';
import type { PickedPoint } from './store';

const at = (x: number, y: number, z: number, normal: [number, number, number] = [0, 0, 1]): PickedPoint => ({ point: [x, y, z], normal });

describe('buildMeasurement', () => {
  it('distance with components', () => {
    const r = buildMeasurement(1, 'distance', [at(0, 0, 0), at(40, 30, 0)]);
    expect(r).toEqual({ ok: true, m: { id: 1, mode: 'distance', points: [[0, 0, 0], [40, 30, 0]], value: 50, components: [40, 30, 0] } });
  });

  it('perpendicular distance from the first face', () => {
    const r = buildMeasurement(2, 'perpendicular', [at(20, 15, 0, [0, 0, -1]), at(27, 9, 15)]);
    expect(r.ok && r.m.value).toBe(15);
    expect(r.ok && r.m.mode === 'perpendicular' && r.m.foot).toEqual([27, 9, 0]);
  });

  it('diameter, and a notice for collinear points', () => {
    const r = buildMeasurement(3, 'diameter', [at(5, 0, 0), at(0, 5, 0), at(-5, 0, 0)]);
    expect(r.ok && r.m.value).toBeCloseTo(10, 12);
    expect(buildMeasurement(4, 'diameter', [at(0, 0, 0), at(1, 0, 0), at(2, 0, 0)])).toEqual({ ok: false, notice: COLLINEAR_NOTICE });
  });

  it('angle at the second point', () => {
    const r = buildMeasurement(5, 'angle', [at(0, 0, 0), at(40, 0, 0), at(40, 30, 0)]);
    expect(r.ok && r.m.value).toBeCloseTo(90, 12);
  });
});

describe('measure store', () => {
  it('collects points until the mode has all of them', () => {
    const s = createMeasureStore();
    s.getState().addPoint(at(0, 0, 0));
    expect(s.getState().pending).toHaveLength(1);
    expect(s.getState().measurements).toHaveLength(0);
    s.getState().addPoint(at(40, 0, 0));
    expect(s.getState().pending).toHaveLength(0);
    expect(s.getState().measurements.map((m) => m.value)).toEqual([40]);
  });

  it('changing the mode drops the points in progress', () => {
    const s = createMeasureStore();
    s.getState().addPoint(at(0, 0, 0));
    s.getState().setMode('angle');
    expect(s.getState().pending).toHaveLength(0);
    s.getState().addPoint(at(0, 0, 0));
    s.getState().addPoint(at(1, 0, 0));
    expect(s.getState().measurements).toHaveLength(0);
    s.getState().addPoint(at(1, 1, 0));
    expect(s.getState().measurements[0].value).toBeCloseTo(90, 12);
  });

  it('collinear rim points give a notice and no measurement', () => {
    const s = createMeasureStore();
    s.getState().setMode('diameter');
    for (const x of [0, 1, 2]) s.getState().addPoint(at(x, 0, 0));
    expect(s.getState().measurements).toHaveLength(0);
    expect(s.getState().notice).toBe(COLLINEAR_NOTICE);
    s.getState().addPoint(at(0, 0, 0));
    expect(s.getState().notice).toBeNull();
  });

  it('removes one measurement and clears all', () => {
    const s = createMeasureStore();
    for (const x of [10, 20, 30]) {
      s.getState().addPoint(at(0, 0, 0));
      s.getState().addPoint(at(x, 0, 0));
    }
    const ids = s.getState().measurements.map((m) => m.id);
    s.getState().remove(ids[1]);
    expect(s.getState().measurements.map((m) => m.value)).toEqual([10, 30]);
    s.getState().clearAll();
    expect(s.getState().measurements).toEqual([]);
  });
});
