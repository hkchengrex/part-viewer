// Picking reference objects. They live under `viewport.overlay`, which `viewport.pick` never returns,
// so the references feature (dragging) and the measure tool (points on a reference object) ray-cast
// them here.

import * as THREE from 'three';
import type { Viewport } from '../../contract/viewport';
import { clientToNdc } from '../measure/scene';

/** userData flag on the body mesh of every reference object. */
export const REFERENCE_BODY_FLAG = 'pvReferenceBody';

export interface ReferenceHit {
  /** The reference object's root group. */
  root: THREE.Object3D;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  face: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Distance from the ray origin, to compare with a hit on a part. */
  distance: number;
}

/** The ray under a client point, from the current camera. */
export function rayAt(viewport: Viewport, clientX: number, clientY: number): THREE.Ray | null {
  const ndc = clientToNdc(viewport, clientX, clientY);
  if (!ndc) return null;
  const camera = viewport.camera;
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray.clone();
}

function bodies(viewport: Viewport): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  viewport.overlay.traverseVisible((o) => {
    if (o.userData[REFERENCE_BODY_FLAG] === true) found.push(o as THREE.Mesh);
  });
  return found;
}

/** The nearest reference object under a client point, or null. */
export function pickReference(viewport: Viewport, clientX: number, clientY: number): ReferenceHit | null {
  const ray = rayAt(viewport, clientX, clientY);
  if (!ray) return null;
  const meshes = bodies(viewport);
  if (meshes.length === 0) return null;
  const raycaster = new THREE.Raycaster(ray.origin, ray.direction);
  viewport.overlay.updateMatrixWorld(true);
  const hit = raycaster.intersectObjects(meshes, false).find((h) => h.face);
  if (!hit || !hit.face) return null;
  const mesh = hit.object as THREE.Mesh;
  const pos = mesh.geometry.getAttribute('position');
  const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
  const face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [corner(hit.face.a), corner(hit.face.b), corner(hit.face.c)];
  const normal = new THREE.Vector3().subVectors(face[1], face[0]).cross(new THREE.Vector3().subVectors(face[2], face[0])).normalize();
  return { root: mesh.parent ?? mesh, point: hit.point.clone(), normal, face, distance: hit.distance };
}
