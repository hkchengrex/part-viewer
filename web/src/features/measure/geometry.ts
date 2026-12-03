// Pure geometry of the measure tool. Every input point is one the user clicked; nothing here looks for
// features in the model.

import type { Vec3 } from '@shared/types';

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Distance from the cursor (screen px) within which a pick snaps to a triangle vertex. */
export const SNAP_PX = 10;

const EPS = 1e-9;

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/** Straight distance between two points. */
export function distance(a: Vec3, b: Vec3): number {
  return len(sub(b, a));
}

/** The X, Y and Z components of the vector from `a` to `b`, as absolute values. */
export function components(a: Vec3, b: Vec3): Vec3 {
  const d = sub(b, a);
  return [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])];
}

/**
 * Distance of `point` from the plane through `origin` with normal `normal` (any length), and the foot
 * of the perpendicular on the plane. Throws for a zero normal.
 */
export function pointPlaneDistance(origin: Vec3, normal: Vec3, point: Vec3): { distance: number; foot: Vec3 } {
  const n = len(normal);
  if (n < EPS) throw new Error('The plane normal has zero length.');
  const unit = scale(normal, 1 / n);
  const signed = dot(sub(point, origin), unit);
  return { distance: Math.abs(signed), foot: sub(point, scale(unit, signed)) };
}

export interface Circle {
  center: Vec3;
  /** Unit normal of the circle's plane (right-handed with a, b, c). */
  normal: Vec3;
  radius: number;
}

/**
 * The circle through three points, or null when they are (nearly) collinear or coincide. The test is
 * relative to the size of the triangle, so it does not depend on the units.
 */
export function circleFrom3Points(a: Vec3, b: Vec3, c: Vec3): Circle | null {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  const longest = Math.max(dot(ab, ab), dot(ac, ac), dot(sub(c, b), sub(c, b)));
  // |ab x ac| = 2 * area; compare the area against the square of the longest side.
  if (longest < EPS || Math.sqrt(n2) < 1e-6 * longest) return null;
  // Circumcentre: a + ((|ac|^2 (n x ab)) + (|ab|^2 (ac x n))) / (2 |n|^2)
  const t1 = scale(cross(n, ab), dot(ac, ac));
  const t2 = scale(cross(ac, n), dot(ab, ab));
  const offset = scale(add(t1, t2), 1 / (2 * n2));
  const center = add(a, offset);
  return { center, normal: scale(n, 1 / Math.sqrt(n2)), radius: len(offset) };
}

/** The angle at `vertex` between the rays to `a` and `b`, in degrees (0 to 180); null when a ray has zero length. */
export function angleAt(a: Vec3, vertex: Vec3, b: Vec3): number | null {
  const u = sub(a, vertex);
  const v = sub(b, vertex);
  const lu = len(u);
  const lv = len(v);
  if (lu < EPS || lv < EPS) return null;
  const cos = Math.min(1, Math.max(-1, dot(u, v) / (lu * lv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * The index of the candidate (projected triangle vertices, screen px) nearest to the cursor when it is
 * within `maxPx`; otherwise null.
 */
export function snapToVertex(cursor: ScreenPoint, candidates: readonly ScreenPoint[], maxPx = SNAP_PX): number | null {
  let best: number | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  candidates.forEach((p, i) => {
    const d = Math.hypot(p.x - cursor.x, p.y - cursor.y);
    if (d <= maxPx && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}
