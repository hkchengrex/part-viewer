// Private state of the measure tool: the mode, the points picked so far for the next measurement,
// the finished measurements and a notice for the panel.

import { createStore } from 'zustand/vanilla';
import type { Vec3 } from '@shared/types';
import { angleAt, circleFrom3Points, components, distance, pointPlaneDistance } from './geometry';

export type MeasureMode = 'distance' | 'perpendicular' | 'diameter' | 'angle';

export const MODE_POINTS: Record<MeasureMode, number> = { distance: 2, perpendicular: 2, diameter: 3, angle: 3 };

export const MODE_LABELS: Record<MeasureMode, string> = {
  distance: 'Distance',
  perpendicular: 'Perpendicular distance',
  diameter: 'Diameter',
  angle: 'Angle',
};

/** A point the user clicked, with the normal of the surface under it. */
export interface PickedPoint {
  point: Vec3;
  normal: Vec3;
}

export type Measurement =
  | { id: number; mode: 'distance'; points: [Vec3, Vec3]; value: number; components: Vec3 }
  | { id: number; mode: 'perpendicular'; points: [Vec3, Vec3]; normal: Vec3; foot: Vec3; value: number }
  | { id: number; mode: 'diameter'; points: [Vec3, Vec3, Vec3]; center: Vec3; normal: Vec3; value: number }
  | { id: number; mode: 'angle'; points: [Vec3, Vec3, Vec3]; value: number };

export interface MeasureState {
  mode: MeasureMode;
  pending: PickedPoint[];
  measurements: Measurement[];
  notice: string | null;
  setMode(mode: MeasureMode): void;
  /** Adds a picked point; completes a measurement when the mode has all its points. */
  addPoint(p: PickedPoint): void;
  clearPending(): void;
  remove(id: number): void;
  clearAll(): void;
  setNotice(text: string | null): void;
}

export const COLLINEAR_NOTICE = 'The three points lie on one line, so they do not define a circle. Pick three points spread around the rim.';
export const DEGENERATE_ANGLE_NOTICE = 'Two of the points coincide, so there is no angle. Pick three different points.';
export const MOVED_NOTICE = 'Measurements were cleared because the parts moved.';

type Result = { ok: true; m: Measurement } | { ok: false; notice: string };

/** Builds a measurement from complete picks. */
export function buildMeasurement(id: number, mode: MeasureMode, picks: readonly PickedPoint[]): Result {
  const pts = picks.map((p) => p.point);
  switch (mode) {
    case 'distance':
      return { ok: true, m: { id, mode, points: [pts[0], pts[1]], value: distance(pts[0], pts[1]), components: components(pts[0], pts[1]) } };
    case 'perpendicular': {
      const { distance: value, foot } = pointPlaneDistance(pts[0], picks[0].normal, pts[1]);
      return { ok: true, m: { id, mode, points: [pts[0], pts[1]], normal: picks[0].normal, foot, value } };
    }
    case 'diameter': {
      const c = circleFrom3Points(pts[0], pts[1], pts[2]);
      if (!c) return { ok: false, notice: COLLINEAR_NOTICE };
      return { ok: true, m: { id, mode, points: [pts[0], pts[1], pts[2]], center: c.center, normal: c.normal, value: c.radius * 2 } };
    }
    case 'angle': {
      const a = angleAt(pts[0], pts[1], pts[2]);
      if (a === null) return { ok: false, notice: DEGENERATE_ANGLE_NOTICE };
      return { ok: true, m: { id, mode, points: [pts[0], pts[1], pts[2]], value: a } };
    }
  }
}

export const createMeasureStore = () =>
  createStore<MeasureState>()((set, get) => {
    let nextId = 1;
    return {
      mode: 'distance',
      pending: [],
      measurements: [],
      notice: null,
      setMode(mode) {
        if (mode !== get().mode) set({ mode, pending: [] });
      },
      addPoint(p) {
        const { mode, pending, measurements } = get();
        const picks = [...pending, p];
        if (picks.length < MODE_POINTS[mode]) {
          set({ pending: picks, notice: null });
          return;
        }
        const r = buildMeasurement(nextId, mode, picks);
        if (!r.ok) {
          set({ pending: [], notice: r.notice });
          return;
        }
        nextId++;
        set({ pending: [], measurements: [...measurements, r.m], notice: null });
      },
      clearPending() {
        if (get().pending.length) set({ pending: [] });
      },
      remove(id) {
        set({ measurements: get().measurements.filter((m) => m.id !== id) });
      },
      clearAll() {
        set({ measurements: [], pending: [] });
      },
      setNotice(notice) {
        set({ notice });
      },
    };
  });

export const measureStore = createMeasureStore();
