// Where a new reference object goes: on the ground at the model's lowest point, in front of the
// model (its -Y side, toward the default iso camera), in rows. Each object takes the free spot
// nearest the model's centre line in the nearest row that has room, so the group stays compact.
//
// Everything stays within REFERENCE_REACH_MM (or the model's size, if larger) of the model: the
// viewport fits its near and far planes only to overlay objects that close to the parts, so an
// object further out would be cut by the clipping planes. With no model the origin stands in for it.

import type { Vec3 } from '@shared/types';

/** Smallest gap between the model and an object, and between objects. */
export const REFERENCE_GAP_MM = 10;
/** The gap grows with the model, so objects next to a large model are not crowded. */
export const REFERENCE_GAP_FRACTION = 0.1;
/**
 * How far from the model objects may be placed (or the model's largest size, if larger). Matches
 * the reach within which the viewport counts overlay objects for its near and far planes.
 */
export const REFERENCE_REACH_MM = 100;

export interface BoxLike3 {
  min: Vec3;
  max: Vec3;
}

/** The gap used next to `model`. */
export function referenceGap(model: BoxLike3 | null): number {
  if (!model) return REFERENCE_GAP_MM;
  const size = Math.max(model.max[0] - model.min[0], model.max[1] - model.min[1]);
  return Math.max(REFERENCE_GAP_MM, size * REFERENCE_GAP_FRACTION);
}

/** How far from `model` objects may go. */
export function referenceReach(model: BoxLike3 | null): number {
  if (!model) return REFERENCE_REACH_MM;
  return Math.max(REFERENCE_REACH_MM, ...[0, 1, 2].map((i) => model.max[i] - model.min[i]));
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Whether two footprints come closer than `gap` (touching at exactly `gap` is fine). */
function crowds(a: Rect, b: Rect, gap: number): boolean {
  const eps = 1e-6;
  return a.x0 < b.x1 + gap - eps && b.x0 < a.x1 + gap - eps && a.y0 < b.y1 + gap - eps && b.y0 < a.y1 + gap - eps;
}

/**
 * The position (centre of the footprint, on the ground) of an object of `size` placed in front of
 * `model` (null when there is none), clear of the objects already placed (their world boxes).
 */
export function placeReference(model: BoxLike3 | null, placed: readonly BoxLike3[], size: Vec3): Vec3 {
  const gap = referenceGap(model);
  const reach = referenceReach(model);
  const m: Rect = model ? { x0: model.min[0], y0: model.min[1], x1: model.max[0], y1: model.max[1] } : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const ground = model ? model.min[2] : 0;
  const midX = (m.x0 + m.x1) / 2;
  const [w, d] = size;
  const bound: Rect = { x0: m.x0 - reach, y0: m.y0 - reach, x1: m.x1 + reach, y1: m.y1 + reach };
  const others: Rect[] = placed.map((b) => ({ x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] }));
  const obstacles = [...(model ? [m] : []), ...others];

  // Rows: the back edge (largest Y) of a row is just in front of the model or of a placed object.
  const tops = [...new Set([m.y0 - gap, ...others.map((o) => o.y0 - gap)])].sort((a, b) => b - a);
  // Left edges: centred on the model, flush with its sides, or next to a placed object.
  const lefts = [midX - w / 2, m.x0, m.x1 - w, ...others.flatMap((o) => [o.x1 + gap, o.x0 - gap - w])];
  const byCentre = [...new Set(lefts)].sort((a, b) => Math.abs(a + w / 2 - midX) - Math.abs(b + w / 2 - midX) || b - a);

  for (const top of tops) {
    if (top - d < bound.y0) continue;
    for (const left of byCentre) {
      const r: Rect = { x0: left, y0: top - d, x1: left + w, y1: top };
      if (r.x0 < bound.x0 || r.x1 > bound.x1) continue;
      if (obstacles.some((o) => crowds(r, o, gap))) continue;
      return [left + w / 2, top - d / 2, ground];
    }
  }
  // No room within reach: a new row in front of everything, centred on the model.
  const front = Math.min(m.y0, ...others.map((o) => o.y0)) - gap;
  return [midX, front - d / 2, ground];
}
