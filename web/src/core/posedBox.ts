// The exact axis-aligned box of a part in its current pose. Transforming the corners of the stored box
// overestimates under rotation (a disc turned 45 degrees would grow by a factor of 1.41), so a rotated
// pose takes the box of the transformed vertices. The result is cached per pose: orbiting and redrawing
// cost nothing, and a translation-only pose (explode, steps without rotation) needs no vertex pass.

import * as THREE from 'three';

const EPS = 1e-12;

/** True when the matrix has no rotation, scale or projection: a pure translation. */
export function isTranslationOnly(e: ArrayLike<number>): boolean {
  return (
    Math.abs(e[0] - 1) < EPS && Math.abs(e[5] - 1) < EPS && Math.abs(e[10] - 1) < EPS &&
    Math.abs(e[1]) < EPS && Math.abs(e[2]) < EPS && Math.abs(e[4]) < EPS &&
    Math.abs(e[6]) < EPS && Math.abs(e[8]) < EPS && Math.abs(e[9]) < EPS &&
    Math.abs(e[3]) < EPS && Math.abs(e[7]) < EPS && Math.abs(e[11]) < EPS && Math.abs(e[15] - 1) < EPS
  );
}

/** Box of `positions` (x, y, z triples) under the affine matrix `m`, written into `out`. */
export function transformedBox(positions: ArrayLike<number>, m: THREE.Matrix4, out: THREE.Box3): THREE.Box3 {
  const e = m.elements;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0, n = positions.length; i < n; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  if (minX > maxX) return out.makeEmpty();
  return out.set(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
}

/** A part's box, cached for the last pose it was asked for. */
export class PosedBox {
  private readonly key = new Float64Array(16);
  private valid = false;
  private readonly box = new THREE.Box3();

  /**
   * @param positions the part's vertex positions in stored coordinates (each vertex once is enough)
   * @param local the box of those positions
   */
  constructor(
    private readonly positions: ArrayLike<number>,
    private readonly local: THREE.Box3,
  ) {}

  /** The box under `matrix` (the part's world matrix), copied into `out`. */
  get(matrix: THREE.Matrix4, out: THREE.Box3): THREE.Box3 {
    const e = matrix.elements;
    let same = this.valid;
    for (let i = 0; same && i < 16; i++) same = this.key[i] === e[i];
    if (!same) {
      if (this.local.isEmpty()) this.box.makeEmpty();
      else if (isTranslationOnly(e)) this.box.copy(this.local).translate(new THREE.Vector3(e[12], e[13], e[14]));
      else transformedBox(this.positions, matrix, this.box);
      this.key.set(e);
      this.valid = true;
    }
    return out.copy(this.box);
  }
}
