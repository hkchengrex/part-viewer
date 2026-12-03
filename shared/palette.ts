// Part colours: part i in model.parts takes entry i of a fixed 12-colour palette; beyond 12,
// hues continue by the golden angle at fixed saturation and lightness.

/** Twelve distinct medium-lightness colours, readable on a light neutral background. */
export const PALETTE: readonly string[] = Object.freeze([
  '#4e79a7', // blue
  '#f28e2b', // orange
  '#59a14f', // green
  '#e15759', // red
  '#8c6bb1', // purple
  '#17a2b8', // cyan
  '#d4a72c', // ochre
  '#9c755f', // brown
  '#e377c2', // pink
  '#8a9a2b', // olive
  '#a23b72', // plum
  '#5c6bc0', // indigo
]);

export const GOLDEN_ANGLE_DEG = 137.50776405003785;
/** Saturation and lightness (percent) of the continuation colours. */
export const CONTINUATION_SATURATION = 55;
export const CONTINUATION_LIGHTNESS = 52;
/** Hue of the first continuation colour (index 12). */
export const CONTINUATION_START_HUE = 20;

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Colour of the part at index `i` of `model.parts`, as `#rrggbb`. */
export function colorForIndex(i: number): string {
  const n = Math.max(0, Math.floor(i));
  if (n < PALETTE.length) return PALETTE[n];
  const hue = (CONTINUATION_START_HUE + (n - PALETTE.length) * GOLDEN_ANGLE_DEG) % 360;
  return hslToHex(hue, CONTINUATION_SATURATION, CONTINUATION_LIGHTNESS);
}

/** `#rrggbb` as a 0xrrggbb number (the form `THREE.Color.setHex` takes). */
export function hexToNumber(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/** Opacity of reference parts. */
export const REFERENCE_OPACITY = 0.35;
