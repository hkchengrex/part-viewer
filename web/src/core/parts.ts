// The part objects of the viewport: one group per part (named with the part id, its matrix the resolved
// pose) holding a shaded mesh in the part's palette colour, its edge lines, and a dark back-face mesh
// that is shown only while clipping planes are set.

import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import type { GlbPart, ParsedGlb } from '@shared/glb';
import { REFERENCE_OPACITY, colorForIndex, hexToNumber } from '@shared/palette';
import type { Model, ResolvedPart } from '@shared/types';
import { PosedBox } from './posedBox';
import { isPartDrawn } from './visibility';

const EDGE_COLOR = 0x2a2f37;
const EDGE_OPACITY = 0.6;
const CREASE_ANGLE = THREE.MathUtils.degToRad(30);
/** Back faces seen through a section are drawn at this fraction of the part colour. */
const BACK_FACE_SHADE = 0.42;
/** Highlight: the part glows in its own colour, so it stays recognisable; strength per kind. */
const HOVER_EMISSIVE = 0.2;
const HIGHLIGHT_EMISSIVE = 0.38;
export const HOVER_SOURCE = 'core:hover';
const NO_RAYCAST = () => {};

export interface PartObject {
  id: string;
  index: number;
  group: THREE.Group;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  back: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  reference: boolean;
  /** Resolver visibility combined with hidden and isolation. */
  drawn: boolean;
  /** Exact box in the current pose, cached per pose. */
  posedBox: PosedBox;
}

/** Shaded geometry: normals creased at 30 degrees, a bounds tree for fast picking. */
function buildGeometry(indexed: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = toCreasedNormals(indexed, CREASE_ANGLE);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.boundsTree = new MeshBVH(geometry);
  return geometry;
}

function buildEdges(part: GlbPart, indexed: THREE.BufferGeometry): THREE.BufferGeometry {
  if (part.edges && part.edges.length >= 6) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(part.edges, 3));
    g.computeBoundingBox();
    return g;
  }
  return new THREE.EdgesGeometry(indexed, 30);
}

export class PartSet {
  readonly root = new THREE.Group();
  private parts: PartObject[] = [];
  private readonly byId = new Map<string, PartObject>();
  // Edge materials are shared by every part.
  private readonly edgeMaterial = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: EDGE_OPACITY });
  private readonly referenceEdgeMaterial = new THREE.LineBasicMaterial({
    color: EDGE_COLOR,
    transparent: true,
    opacity: EDGE_OPACITY * 0.5,
    depthWrite: false,
  });
  private highlights = new Map<string, Set<string>>();
  private clipping: THREE.Plane[] = [];

  constructor() {
    this.root.name = 'parts';
  }

  get list(): readonly PartObject[] {
    return this.parts;
  }

  get(id: string): PartObject | undefined {
    return this.byId.get(id);
  }

  /** Replaces the parts with those of a model. */
  build(model: Model, geometry: ParsedGlb): void {
    this.clear();
    const byId = new Map(geometry.parts.map((p) => [p.id, p]));
    model.parts.forEach((info, index) => {
      const glbPart = byId.get(info.id);
      if (!glbPart) return;
      const color = new THREE.Color(hexToNumber(colorForIndex(index)));
      const indexed = new THREE.BufferGeometry();
      indexed.setAttribute('position', new THREE.BufferAttribute(glbPart.positions, 3));
      indexed.setIndex(new THREE.BufferAttribute(glbPart.indices, 1));
      const geom = buildGeometry(indexed);
      const edgeGeom = buildEdges(glbPart, indexed);
      indexed.dispose();

      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.72,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        emissive: color,
        emissiveIntensity: 0,
      });
      const mesh = new THREE.Mesh(geom, material);
      mesh.name = `${info.id}:mesh`;
      mesh.raycast = acceleratedRaycast;
      const backMaterial = new THREE.MeshBasicMaterial({
        color: color.clone().multiplyScalar(BACK_FACE_SHADE),
        side: THREE.BackSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const back = new THREE.Mesh(geom, backMaterial);
      back.name = `${info.id}:back`;
      back.visible = false;
      back.raycast = NO_RAYCAST;
      const edges = new THREE.LineSegments(edgeGeom, this.edgeMaterial);
      edges.name = `${info.id}:edges`;
      edges.raycast = NO_RAYCAST;
      const group = new THREE.Group();
      group.name = info.id;
      group.userData.partId = info.id;
      group.matrixAutoUpdate = false;
      group.add(mesh, back, edges);
      this.root.add(group);
      // The GLB's own positions hold each vertex once (the shaded geometry repeats them per triangle).
      const posedBox = new PosedBox(glbPart.positions, new THREE.Box3().setFromArray(glbPart.positions));
      const obj: PartObject = { id: info.id, index, group, mesh, back, edges, reference: false, drawn: true, posedBox };
      this.parts.push(obj);
      this.byId.set(info.id, obj);
    });
    this.applyClipping();
    this.applyHighlights();
  }

  /** Removes and disposes every part. Highlights are kept (they are by part id). */
  clear(): void {
    for (const p of this.parts) {
      p.group.removeFromParent();
      p.mesh.geometry.boundsTree = undefined;
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      p.back.material.dispose();
      p.edges.geometry.dispose();
    }
    this.parts = [];
    this.byId.clear();
  }

  /** Applies resolved poses and visibility (resolver visible, not hidden, isolation). */
  applyPoses(poses: Map<string, ResolvedPart>, hidden: ReadonlySet<string>, isolated: string | null): void {
    for (const p of this.parts) {
      const r = poses.get(p.id);
      if (r) p.group.matrix.fromArray(r.matrix);
      else p.group.matrix.identity();
      p.group.matrixWorldNeedsUpdate = true;
      p.drawn = isPartDrawn(p.id, r, hidden, isolated);
      p.group.visible = p.drawn;
    }
    this.root.updateMatrixWorld(true);
  }

  /** Reference parts: palette colour at 35 % opacity, drawn after opaque parts, no depth writes. */
  applyReferences(referenceIds: ReadonlySet<string>): void {
    for (const p of this.parts) {
      const ref = referenceIds.has(p.id);
      if (ref === p.reference && p.mesh.material.version > 0) continue;
      p.reference = ref;
      for (const m of [p.mesh.material, p.back.material]) {
        m.transparent = ref;
        m.opacity = ref ? REFERENCE_OPACITY : 1;
        m.depthWrite = !ref;
        m.needsUpdate = true;
      }
      p.mesh.renderOrder = ref ? 1 : 0;
      p.back.renderOrder = ref ? 1 : 0;
      p.edges.material = ref ? this.referenceEdgeMaterial : this.edgeMaterial;
      p.edges.renderOrder = ref ? 1 : 0;
    }
  }

  setHighlight(source: string, ids: readonly string[]): void {
    if (ids.length === 0) this.highlights.delete(source);
    else this.highlights.set(source, new Set(ids));
    this.applyHighlights();
  }

  private applyHighlights(): void {
    for (const p of this.parts) {
      let level = 0;
      for (const [source, ids] of this.highlights) {
        if (!ids.has(p.id)) continue;
        level = Math.max(level, source === HOVER_SOURCE ? HOVER_EMISSIVE : HIGHLIGHT_EMISSIVE);
      }
      p.mesh.material.emissiveIntensity = level;
    }
  }

  /** Clipping: front faces clipped, dark back faces shown, edges clipped; none of it when `planes` is empty. */
  setClipping(planes: THREE.Plane[]): void {
    this.clipping = planes.slice();
    this.applyClipping();
  }

  private applyClipping(): void {
    const planes = this.clipping.length ? this.clipping : null;
    this.edgeMaterial.clippingPlanes = planes;
    this.referenceEdgeMaterial.clippingPlanes = planes;
    for (const p of this.parts) {
      p.mesh.material.clippingPlanes = planes;
      p.back.material.clippingPlanes = planes;
      p.back.visible = planes !== null;
    }
  }

  get clippingPlanes(): readonly THREE.Plane[] {
    return this.clipping;
  }

  dispose(): void {
    this.clear();
    this.edgeMaterial.dispose();
    this.referenceEdgeMaterial.dispose();
  }
}
