// Length of the orthographic scale bar: the longest round length (1, 2 or 5 times a power of ten mm)
// that fits in `maxPixels` at the current scale.

const STEPS = [5, 2, 1] as const;

/** The bar length in mm, or null when the scale is unusable (not positive or not finite). */
export function scaleBarLength(mmPerPixel: number, maxPixels: number): number | null {
  if (!(mmPerPixel > 0) || !(maxPixels > 0) || !Number.isFinite(mmPerPixel) || !Number.isFinite(maxPixels)) return null;
  const maxMm = mmPerPixel * maxPixels;
  let exponent = Math.floor(Math.log10(maxMm));
  // Guard against log10 rounding at exact powers of ten.
  if (10 ** (exponent + 1) <= maxMm * (1 + 1e-12)) exponent++;
  for (;;) {
    const decade = 10 ** exponent;
    for (const s of STEPS) {
      const len = s * decade;
      if (len <= maxMm * (1 + 1e-12)) return Number(len.toPrecision(12));
    }
    exponent--;
  }
}
