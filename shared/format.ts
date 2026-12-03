// Text conventions (contracts section 10): sentence case, one decimal except in the measurement panel.

/** A box with array corners (`BBox`) or vector corners (`THREE.Box3`). */
export type BoxLike =
  | { min: readonly number[]; max: readonly number[] }
  | { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };

/** Rounds to `decimals` places and drops trailing zeros; never returns "-0". */
export function formatNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return String(value);
  const f = 10 ** decimals;
  const rounded = Math.round(value * f + (value >= 0 ? 1e-9 : -1e-9)) / f;
  const s = rounded.toFixed(decimals);
  const trimmed = decimals > 0 ? s.replace(/\.?0+$/, '') : s;
  return trimmed === '-0' ? '0' : trimmed;
}

/** `40 mm`, `12.5 mm`; `24.26 mm` with decimals = 2. */
export function formatMm(value: number, decimals = 1): string {
  return `${formatNumber(value, decimals)} mm`;
}

/** One decimal, trailing zero dropped: `90°`, `22.5°`. */
export function formatDeg(value: number): string {
  return `${formatNumber(value, 1)}°`;
}

function boxSize(box: BoxLike): [number, number, number] {
  const { min, max } = box;
  if (Array.isArray(min)) {
    const a = min as readonly number[];
    const b = max as readonly number[];
    return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  }
  const a = min as { x: number; y: number; z: number };
  const b = max as { x: number; y: number; z: number };
  return [b.x - a.x, b.y - a.y, b.z - a.z];
}

/** `40 x 30 x 15 mm` (x, y, z extents, one decimal). */
export function formatSize(box: BoxLike): string {
  const [x, y, z] = boxSize(box);
  return `${formatNumber(x)} x ${formatNumber(y)} x ${formatNumber(z)} mm`;
}
