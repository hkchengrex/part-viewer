// Pure layout of the grid and the dimension lines.

export type Vec3 = [number, number, number];

export interface BoxLike {
  min: Vec3;
  max: Vec3;
}

/** Minor and major grid spacing in millimetres for a model whose largest dimension is `maxDimension`. */
export function gridSteps(maxDimension: number): { minor: number; major: number } {
  return maxDimension < 50 ? { minor: 1, major: 10 } : { minor: 10, major: 50 };
}

export interface GridLayout {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Height of the grid plane: the model's lowest point. */
  z: number;
  minor: number;
  major: number;
}

/** The grid with no model open: 200 mm square, centred on the origin, at z = 0. */
export const DEFAULT_GRID: GridLayout = { minX: -100, maxX: 100, minY: -100, maxY: 100, z: 0, minor: 10, major: 50 };

/** A grid under `box`: covering it plus a margin, its edges snapped outward to major lines. */
export function gridLayout(box: BoxLike): GridLayout {
  const size = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  const maxDimension = Math.max(...size, 0);
  const { minor, major } = gridSteps(maxDimension);
  const margin = Math.max(maxDimension * 0.1, minor * 2);
  const down = (v: number) => Math.floor((v - margin) / major + 1e-9) * major;
  const up = (v: number) => Math.ceil((v + margin) / major - 1e-9) * major;
  return { minX: down(box.min[0]), maxX: up(box.max[0]), minY: down(box.min[1]), maxY: up(box.max[1]), z: box.min[2], minor, major };
}

/** Values from `min` to `max` in steps of `step` (both ends included when they are on the step). */
export function steps(min: number, max: number, step: number): number[] {
  const out: number[] = [];
  const first = Math.ceil(min / step - 1e-9);
  const last = Math.floor(max / step + 1e-9);
  for (let i = first; i <= last; i++) out.push(i * step);
  return out;
}

export interface DimensionLine {
  axis: 'x' | 'y' | 'z';
  /** The measured extent, in millimetres. */
  length: number;
  /** Ends of the dimension line, just outside the box. */
  start: Vec3;
  end: Vec3;
  /** Unit direction from the box toward the line: the ticks run along it. */
  out: Vec3;
  /** Where the label goes. */
  label: Vec3;
  /** False when the line runs almost along the view direction and would collapse to a point. */
  visible: boolean;
}

export interface ViewInfo {
  /** Unit vector from the scene toward the camera. */
  back: Vec3;
  /** Unit vector pointing right on screen. */
  right: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Distance of the lines from the box, in millimetres. */
export function dimensionOffset(box: BoxLike): number {
  const maxDimension = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  return Math.max(maxDimension * 0.06, 0.5);
}

/**
 * X, Y and Z dimension lines for `box`, seen as `view` describes. The X and Y lines lie on the
 * bottom of the box, on the sides that face the camera; the Z line stands at the vertical edge that
 * is furthest right on screen (the back one when two line up). Each is offset outward by `offset`.
 */
export function placeDimensions(box: BoxLike, view: ViewInfo, offset = dimensionOffset(box)): DimensionLine[] {
  const { min, max } = box;
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const hidden = (axis: Vec3) => Math.abs(dot(axis, view.back)) > 0.985;

  const ySide = view.back[1] <= 0 ? -1 : 1;
  const yLine = ySide < 0 ? min[1] - offset : max[1] + offset;
  const xDim: DimensionLine = {
    axis: 'x',
    length: max[0] - min[0],
    start: [min[0], yLine, min[2]],
    end: [max[0], yLine, min[2]],
    out: [0, ySide, 0],
    label: [centre[0], yLine, min[2]],
    visible: !hidden([1, 0, 0]),
  };

  const xSide = view.back[0] >= 0 ? 1 : -1;
  const xLine = xSide > 0 ? max[0] + offset : min[0] - offset;
  const yDim: DimensionLine = {
    axis: 'y',
    length: max[1] - min[1],
    start: [xLine, min[1], min[2]],
    end: [xLine, max[1], min[2]],
    out: [xSide, 0, 0],
    label: [xLine, centre[1], min[2]],
    visible: !hidden([0, 1, 0]),
  };

  // The vertical edge furthest right on screen; on a tie the one further from the camera, which
  // perspective draws further in, so its label stays inside the framed view.
  let best: { x: number; y: number; score: number; near: number } | null = null;
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]]) {
      const p: Vec3 = [x, y, 0];
      const score = dot(p, view.right);
      const near = dot(p, view.back);
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && near < best.near)) best = { x, y, score, near };
    }
  const corner = best!;
  // Outward: horizontal, away from the box centre through that corner.
  let ox = Math.sign(corner.x - centre[0]) * (max[0] > min[0] ? 1 : 0);
  let oy = Math.sign(corner.y - centre[1]) * (max[1] > min[1] ? 1 : 0);
  // Prefer the outward direction that points right on screen.
  const rx = ox * view.right[0];
  const ry = oy * view.right[1];
  if (Math.abs(rx) >= Math.abs(ry)) oy = 0;
  else ox = 0;
  if (ox === 0 && oy === 0) ox = 1;
  const zx = corner.x + ox * offset;
  const zy = corner.y + oy * offset;
  const zDim: DimensionLine = {
    axis: 'z',
    length: max[2] - min[2],
    start: [zx, zy, min[2]],
    end: [zx, zy, max[2]],
    out: [ox, oy, 0],
    label: [zx, zy, centre[2]],
    visible: !hidden([0, 0, 1]),
  };
  return [xDim, yDim, zDim];
}

/** A scene label on the screen: its centre in pixels and its text. */
export interface LabelSpot {
  x: number;
  y: number;
  text: string;
}

/**
 * Estimated on-screen size of a scene label (.pv-scene-label: small tabular digits, 6 px side padding,
 * a 1 px border), a little generous so near misses also count as overlaps.
 */
export function labelSize(text: string): { w: number; h: number } {
  return { w: text.length * 7.5 + 16, h: 22 };
}

/** A box on the screen: top left corner and size, in pixels. */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsOverlap(a: ScreenRect, b: ScreenRect, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/**
 * Which of `candidates` can be shown: those that overlap neither a `fixed` box (labels that are always
 * shown: dimension labels, labels of other features) nor a candidate kept before them. A null candidate
 * (not on the screen) is kept. Returns one flag per candidate.
 */
export function declutterRects(fixed: ScreenRect[], candidates: (ScreenRect | null)[], gap = 2): boolean[] {
  const kept: ScreenRect[] = [...fixed];
  return candidates.map((c) => {
    if (!c) return true;
    if (kept.some((k) => rectsOverlap(c, k, gap))) return false;
    kept.push(c);
    return true;
  });
}

/** The estimated box of a label centred on `spot`. */
export function spotRect(spot: LabelSpot): ScreenRect {
  const { w, h } = labelSize(spot.text);
  return { x: spot.x - w / 2, y: spot.y - h / 2, width: w, height: h };
}

/**
 * declutterRects for labels known only by their centre and text (sizes estimated with labelSize).
 */
export function declutterLabels(fixed: LabelSpot[], candidates: LabelSpot[], gap = 4): boolean[] {
  return declutterRects(fixed.map(spotRect), candidates.map(spotRect), gap);
}
