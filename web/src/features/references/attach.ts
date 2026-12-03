// Viewport work of the references feature: builds the objects under the overlay, places them, labels
// them, and lets the user drag them on the ground plane.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import type { FeatureInitContext } from '../../contract/feature';
import type { Viewport } from '../../contract/viewport';
import type { Vec3 } from '@shared/types';
import { disposeTree, tokenColor } from '../measure/scene';
import { placeReference } from './layout';
import type { BoxLike3 } from './layout';
import { REFERENCE_SPECS, buildReference } from './objects';
import type { ReferenceKind } from './objects';
import { REFERENCE_BODY_FLAG, pickReference, rayAt } from './pick';
import { referencesStore } from './store';
import type { ReferencesState } from './store';

/**
 * Minimum on-screen spacing of the ruler's number labels, side by side (x) or stacked (y); numbers
 * are thinned out below it. Sized for a three-digit label in the kit's label style.
 */
const RULER_NUMBER_SPACING_PX = { x: 44, y: 24 };
/**
 * Estimated size of a scene label in the kit's label style (12 px text, padding and border), used to
 * keep labels apart; createLabel gives no measurements. Generous on purpose.
 */
const LABEL_CHAR_PX = 7.2;
const LABEL_PAD_PX = 18;
const LABEL_HEIGHT_PX = 22;
/** Space between an object's lowest point on screen and its name label, and between stacked labels. */
const LABEL_GAP_PX = 6;
const MAX_LABEL_STEPS = 12;

interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function rectsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

type ScreenPoint = [number, number];

/** Convex hull (counter-clockwise in screen axes, monotone chain) of `points`. */
function convexHull(points: ScreenPoint[]): ScreenPoint[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: ScreenPoint, a: ScreenPoint, b: ScreenPoint) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: ScreenPoint[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: ScreenPoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Whether a rectangle overlaps a convex polygon (separating axis test). */
function rectOverlapsHull(r: ScreenRect, hull: ScreenPoint[]): boolean {
  if (hull.length === 0) return false;
  const corners: ScreenPoint[] = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x1, r.y1],
    [r.x0, r.y1],
  ];
  const axes: ScreenPoint[] = [
    [1, 0],
    [0, 1],
  ];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    axes.push([-(b[1] - a[1]), b[0] - a[0]]);
  }
  for (const [ax, ay] of axes) {
    if (ax === 0 && ay === 0) continue;
    let rMin = Infinity, rMax = -Infinity, hMin = Infinity, hMax = -Infinity;
    for (const [x, y] of corners) {
      const d = x * ax + y * ay;
      rMin = Math.min(rMin, d);
      rMax = Math.max(rMax, d);
    }
    for (const [x, y] of hull) {
      const d = x * ax + y * ay;
      hMin = Math.min(hMin, d);
      hMax = Math.max(hMax, d);
    }
    if (rMax <= hMin || hMax <= rMin) return false;
  }
  return true;
}

function labelRect(cx: number, cy: number, text: string): ScreenRect {
  const w = text.length * LABEL_CHAR_PX + LABEL_PAD_PX;
  return { x0: cx - w / 2, y0: cy - LABEL_HEIGHT_PX / 2, x1: cx + w / 2, y1: cy + LABEL_HEIGHT_PX / 2 };
}

interface Placed {
  kind: ReferenceKind;
  root: THREE.Group;
  label: ReturnType<Viewport['createLabel']>;
  numbers: { value: number; local: THREE.Vector3; label: ReturnType<Viewport['createLabel']>; visible: boolean }[];
}

function toBox(b: THREE.Box3): BoxLike3 {
  return { min: b.min.toArray() as Vec3, max: b.max.toArray() as Vec3 };
}

/** Frames the visible parts together with every reference object. */
export function fitModelAndReferences(viewport: Viewport): void {
  const box = viewport.getVisibleBox().clone().union(referenceObjectsBox(viewport));
  viewport.fit(box.isEmpty() ? undefined : box);
}

/** The world box of every reference object under the overlay (empty when there is none). */
export function referenceObjectsBox(viewport: Viewport): THREE.Box3 {
  const box = new THREE.Box3();
  viewport.overlay.updateMatrixWorld(true);
  viewport.overlay.traverse((o) => {
    if (o.userData[REFERENCE_BODY_FLAG] === true) box.union(new THREE.Box3().setFromObject(o));
  });
  return box;
}

export function attachReferences({ viewport, store }: FeatureInitContext, refs: StoreApi<ReferencesState> = referencesStore): () => void {
  const colors = {
    body: tokenColor('--pv-color-border-strong', '#b9bfc8'),
    edge: tokenColor('--pv-color-text-muted', '#5a6270'),
    ticks: tokenColor('--pv-color-text', '#1d2128'),
  };
  const placed = new Map<ReferenceKind, Placed>();

  const modelBox = (): BoxLike3 | null => {
    if (!store.getState().model) return null;
    const b = viewport.getVisibleBox();
    return b.isEmpty() ? null : toBox(b);
  };

  /** Ruler numbers follow their object; name labels are placed on screen before each frame. */
  const syncLabels = (p: Placed) => {
    for (const n of p.numbers) n.label.position.copy(n.local).add(p.root.position);
  };

  const place = (p: Placed, others: Placed[]) => {
    const spec = REFERENCE_SPECS[p.kind];
    const boxes = others.map((o) => toBox(new THREE.Box3().setFromObject(o.root)));
    p.root.position.fromArray(placeReference(modelBox(), boxes, spec.size));
    p.root.updateMatrixWorld(true);
    syncLabels(p);
  };

  const add = (kind: ReferenceKind) => {
    const spec = REFERENCE_SPECS[kind];
    const built = buildReference(kind, colors);
    built.body.userData[REFERENCE_BODY_FLAG] = true;
    built.root.userData.pvReference = kind;
    viewport.overlay.add(built.root);
    const p: Placed = {
      kind,
      root: built.root,
      label: viewport.createLabel(spec.name),
      numbers: built.numbers.map((n) => ({ ...n, label: viewport.createLabel(String(n.value)), visible: true })),
    };
    place(p, [...placed.values()]);
    placed.set(kind, p);
  };

  const remove = (kind: ReferenceKind) => {
    const p = placed.get(kind);
    if (!p) return;
    placed.delete(kind);
    p.label.dispose();
    for (const n of p.numbers) n.label.dispose();
    disposeTree(p.root);
  };

  const sync = (items: readonly ReferenceKind[]): boolean => {
    let added = false;
    for (const kind of [...placed.keys()]) if (!items.includes(kind)) remove(kind);
    for (const kind of items)
      if (!placed.has(kind)) {
        add(kind);
        added = true;
      }
    viewport.requestRender();
    return added;
  };

  /** Lays every object out again, in the order added (after another model has opened). */
  const relayout = () => {
    const done: Placed[] = [];
    for (const kind of refs.getState().items) {
      const p = placed.get(kind);
      if (!p) continue;
      place(p, done);
      done.push(p);
    }
    viewport.requestRender();
  };

  /** A client point at the depth (NDC z) of `world`, back in world coordinates. */
  const clientToWorld = (x: number, y: number, world: THREE.Vector3): THREE.Vector3 | null => {
    const rect = viewport.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const camera = viewport.camera;
    camera.updateMatrixWorld();
    const depth = world.clone().project(camera).z;
    if (!Number.isFinite(depth)) return null;
    // Inside the depth range, where the viewport shows labels; the depth does not change where the
    // label appears on screen.
    const z = Math.min(0.999, Math.max(-0.999, depth));
    return new THREE.Vector3(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1, z).unproject(camera);
  };

  /** The screen rectangle of an object's world box; null when part of it is outside the depth range. */
  // The screen outline of a world box: its bounding rectangle and the convex hull of its corners
  // (a long object seen at an angle covers far less than its rectangle). Null when a corner is
  // behind a perspective camera, where screen positions mean nothing.
  const boxShape = (box: THREE.Box3): { rect: ScreenRect; hull: ScreenPoint[] } | null => {
    if (box.isEmpty()) return null;
    const r = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const points: ScreenPoint[] = [];
    const camera = viewport.camera;
    camera.updateMatrixWorld();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const corner = new THREE.Vector3(x, y, z);
          if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera && corner.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0) return null;
          const s = viewport.project(corner);
          points.push([s.x, s.y]);
          r.x0 = Math.min(r.x0, s.x);
          r.y0 = Math.min(r.y0, s.y);
          r.x1 = Math.max(r.x1, s.x);
          r.y1 = Math.max(r.y1, s.y);
        }
    return { rect: r, hull: convexHull(points) };
  };
  const objectShape = (p: Placed) => boxShape(new THREE.Box3().setFromObject(p.root));

  // Before each frame: each name label goes just below its object on screen and moves further down
  // until it clears the other labels and objects; the ruler's numbers are thinned out so that they
  // crowd neither each other nor a name label. Positions change freely (no frame is requested);
  // labels are shown or hidden only when that changes, so an idle viewport stays idle.
  const removeBeforeRender = viewport.onBeforeRender(() => {
    const list = refs
      .getState()
      .items.map((k) => placed.get(k))
      .filter((p): p is Placed => p !== undefined);
    if (list.length === 0) return;
    const shapes = list.map(objectShape);
    const objects = shapes.filter((s): s is NonNullable<typeof s> => s !== null).map((s) => s.hull);
    const parts = boxShape(viewport.getVisibleBox());
    if (parts) objects.push(parts.hull);
    const names: ScreenRect[] = [];
    list.forEach((p, i) => {
      const own = shapes[i]?.rect;
      const anchor = new THREE.Vector3(p.root.position.x, p.root.position.y - REFERENCE_SPECS[p.kind].size[1] / 2, p.root.position.z);
      if (!own) {
        // Partly behind the camera: no screen layout is possible; keep the label at the front edge.
        p.label.position.copy(anchor);
        return;
      }
      const text = REFERENCE_SPECS[p.kind].name;
      const half = labelRect(0, 0, text).x1;
      const midX = (own.x0 + own.x1) / 2;
      const midY = (own.y0 + own.y1) / 2;
      // A label keeps a small gap from objects, so the obstacle test uses the label grown by it.
      const blocked = (r: ScreenRect) => {
        const grown = { x0: r.x0 - LABEL_GAP_PX / 2, y0: r.y0 - LABEL_GAP_PX / 2, x1: r.x1 + LABEL_GAP_PX / 2, y1: r.y1 + LABEL_GAP_PX / 2 };
        return names.some((n) => rectsOverlap(grown, n)) || objects.some((o) => rectOverlapsHull(grown, o));
      };
      // Next to the object: below, right, left, above (centred on its outline's rectangle); else the
      // same four moved outward step by step, nearest first, until one is clear.
      const step = LABEL_HEIGHT_PX + LABEL_GAP_PX;
      let chosen: ScreenPoint | null = null;
      for (let k = 0; k <= MAX_LABEL_STEPS && !chosen; k++) {
        const candidates: ScreenPoint[] = [
          [midX, own.y1 + LABEL_GAP_PX + LABEL_HEIGHT_PX / 2 + k * step],
          [own.x1 + LABEL_GAP_PX + half + k * step, midY],
          [own.x0 - LABEL_GAP_PX - half - k * step, midY],
          [midX, own.y0 - LABEL_GAP_PX - LABEL_HEIGHT_PX / 2 - k * step],
        ];
        chosen = candidates.find(([x, y]) => !blocked(labelRect(x, y, text))) ?? null;
      }
      const [cx, cy] = chosen ?? [midX, own.y1 + LABEL_GAP_PX + LABEL_HEIGHT_PX / 2];
      const r = labelRect(cx, cy, text);
      names.push(r);
      const world = clientToWorld(cx, cy, anchor);
      if (world) p.label.position.copy(world);
    });
    for (const p of list) {
      if (p.numbers.length < 2) continue;
      const a = viewport.project(p.numbers[0].label.position);
      const b = viewport.project(p.numbers[1].label.position);
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      const every = [1, 2, 5, 15].find((k) => k * dx >= RULER_NUMBER_SPACING_PX.x || k * dy >= RULER_NUMBER_SPACING_PX.y) ?? 15;
      p.numbers.forEach((n, i) => {
        const at = viewport.project(n.label.position);
        const underName = names.some((r) => rectsOverlap(labelRect(at.x, at.y, String(n.value)), r));
        const visible = i % every === 0 && !underName;
        if (visible !== n.visible) {
          n.visible = visible;
          n.label.setVisible(visible);
        }
      });
    }
  });

  // --- Dragging on the ground plane ---------------------------------------------------------
  let drag: { p: Placed; plane: THREE.Plane; offset: THREE.Vector3; pointerId: number } | null = null;

  const groundPoint = (plane: THREE.Plane, clientX: number, clientY: number): THREE.Vector3 | null => {
    const ray = rayAt(viewport, clientX, clientY);
    if (!ray) return null;
    return ray.intersectPlane(plane, new THREE.Vector3());
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag) return;
    // While measuring, a click on a reference object picks a point on it instead.
    if (store.getState().tool === 'measure') return;
    const hit = pickReference(viewport, e.clientX, e.clientY);
    if (!hit) return;
    const p = [...placed.values()].find((x) => x.root === hit.root);
    if (!p) return;
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -p.root.position.z);
    const start = groundPoint(plane, e.clientX, e.clientY);
    if (!start) return;
    e.stopPropagation();
    e.preventDefault();
    drag = { p, plane, offset: p.root.position.clone().sub(start), pointerId: e.pointerId };
    viewport.setOrbitEnabled(false);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const at = groundPoint(drag.plane, e.clientX, e.clientY);
    if (!at) return;
    drag.p.root.position.set(at.x + drag.offset.x, at.y + drag.offset.y, drag.p.root.position.z);
    drag.p.root.updateMatrixWorld(true);
    syncLabels(drag.p);
    viewport.requestRender();
  };

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerUp, true);
    viewport.setOrbitEnabled(true);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag();
  };

  viewport.domElement.addEventListener('pointerdown', onPointerDown, true);

  sync(refs.getState().items);
  const unsubscribeRefs = refs.subscribe((s, prev) => {
    // An object the user just added is framed together with the model, so it is never off screen or
    // right in front of the camera.
    if (s.items !== prev.items && sync(s.items)) fitModelAndReferences(viewport);
  });
  const unsubscribeCore = store.subscribe((s, prev) => {
    const opened = s.status === 'ready' && (prev.status !== 'ready' || s.model !== prev.model);
    const closed = s.model === null && prev.model !== null;
    if (opened || closed) relayout();
  });

  return () => {
    unsubscribeRefs();
    unsubscribeCore();
    removeBeforeRender();
    endDrag();
    viewport.domElement.removeEventListener('pointerdown', onPointerDown, true);
    for (const kind of [...placed.keys()]) remove(kind);
    viewport.requestRender();
  };
}
