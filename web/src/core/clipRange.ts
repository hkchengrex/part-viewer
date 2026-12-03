// What the near and far planes are fitted to. Every part (hidden or not) and the camera target always
// count. An overlay object counts only while it is drawn (visible through its whole ancestor chain, with
// a material that draws) and only within OVERLAY_REACH of the parts: what lies further out may be
// clipped. Helper geometry with huge bounds (an invisible drag plane, axis lines scaled to a kilometre)
// therefore cannot push the near plane past the model, and a helper placed at a depth taken from the
// clip planes cannot make them grow from frame to frame.

import * as THREE from 'three';

/** Overlay objects count up to this far from the parts, or the parts' largest size if that is more. */
export const OVERLAY_REACH_MIN_MM = 100;

const _objBox = new THREE.Box3();
const _size = new THREE.Vector3();
const _bound = new THREE.Box3();

function materialDraws(material: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!material) return false;
  const list = Array.isArray(material) ? material : [material];
  return list.some((m) => m.visible !== false && !(m.transparent && m.opacity <= 0) && (m.colorWrite !== false || m.depthWrite !== false));
}

/** Bounds of one drawable object in world space, or null when it has no geometry that draws. */
function drawnBounds(o: THREE.Object3D, out: THREE.Box3): THREE.Box3 | null {
  const r = o as THREE.Mesh;
  if (!r.geometry || !materialDraws(r.material as THREE.Material | THREE.Material[] | undefined)) return null;
  const inst = o as THREE.InstancedMesh;
  if (inst.isInstancedMesh) {
    if (inst.boundingBox === null) inst.computeBoundingBox();
    out.copy(inst.boundingBox!);
  } else {
    if (r.geometry.boundingBox === null) r.geometry.computeBoundingBox();
    out.copy(r.geometry.boundingBox!);
  }
  if (out.isEmpty()) return null;
  return out.applyMatrix4(o.matrixWorld);
}

/** Adds to `out` the drawn parts of `root` (visible all the way down from it) clipped to `bound`. */
export function expandByDrawn(root: THREE.Object3D, bound: THREE.Box3, out: THREE.Box3): THREE.Box3 {
  const visit = (o: THREE.Object3D) => {
    if (!o.visible) return;
    const b = drawnBounds(o, _objBox);
    if (b && b.intersectsBox(bound)) out.union(b.intersect(bound));
    for (const c of o.children) visit(c);
  };
  visit(root);
  return out;
}

function visibleThroughAncestors(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * The box the clip range is fitted to: `partsRoot` (all parts, drawn or not), `target`, and the drawn
 * objects under `overlay` within the reach of the parts. `fallback` stands in for missing parts.
 */
export function clipContentBox(
  partsRoot: THREE.Object3D,
  overlay: THREE.Object3D,
  target: THREE.Vector3,
  fallback: THREE.Box3,
  out = new THREE.Box3(),
): THREE.Box3 {
  partsRoot.updateWorldMatrix(true, true);
  overlay.updateWorldMatrix(true, true);
  out.makeEmpty().expandByObject(partsRoot);
  if (out.isEmpty()) out.copy(fallback);
  const size = out.getSize(_size);
  const reach = Math.max(size.x, size.y, size.z, OVERLAY_REACH_MIN_MM);
  _bound.copy(out).expandByScalar(reach);
  if (visibleThroughAncestors(overlay)) expandByDrawn(overlay, _bound, out);
  return out.expandByPoint(target);
}
