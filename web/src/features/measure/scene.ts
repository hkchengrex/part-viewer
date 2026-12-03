// Small scene helpers shared by the measurement and inspection features (measure, references,
// section, views). Colours come from the design tokens, never from literals in feature code.

import * as THREE from 'three';
import type { Viewport } from '../../contract/viewport';

/** Reads a colour design token (`--pv-color-*`); `fallback` is used outside a browser (unit tests). */
export function tokenColor(name: string, fallback: string): THREE.Color {
  let value = '';
  if (typeof document !== 'undefined' && typeof getComputedStyle !== 'undefined') {
    value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  const color = new THREE.Color();
  try {
    color.setStyle(value || fallback);
  } catch {
    color.setStyle(fallback);
  }
  return color;
}

/** World size (mm) of one screen pixel at `point`, for any camera; 1 when it cannot be computed. */
export function worldPerPixel(viewport: Viewport, point: THREE.Vector3): number {
  const camera = viewport.camera;
  camera.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const a = viewport.project(point);
  const b = viewport.project(point.clone().add(right));
  const px = Math.hypot(b.x - a.x, b.y - a.y);
  return px > 1e-9 && Number.isFinite(px) ? 1 / px : 1;
}

/** Disposes the geometries and materials of an object tree and removes it from its parent. */
export function disposeTree(root: THREE.Object3D): void {
  root.removeFromParent();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

/** Normalised device coordinates of a client point inside the viewport's element. */
export function clientToNdc(viewport: Viewport, clientX: number, clientY: number): THREE.Vector2 | null {
  const rect = viewport.domElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
}
