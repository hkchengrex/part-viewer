// Viewport work of the measure tool: listens to canvas clicks while it holds the tool, shows a marker
// that follows the cursor on the surface, and draws every measurement under the overlay. Every point
// comes from a click of the user; nothing is detected in the geometry.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import { formatDeg, formatMm } from '@shared/format';
import type { Vec3 } from '@shared/types';
import type { FeatureInitContext } from '../../contract/feature';
import { isClick } from '../../contract/pointer';
import type { CoreState } from '../../contract/store';
import type { SceneLabel, Viewport } from '../../contract/viewport';
import { pickReference, rayAt } from '../references/pick';
import { snapToVertex } from './geometry';
import { disposeTree, tokenColor, worldPerPixel } from './scene';
import { MOVED_NOTICE, measureStore } from './store';
import type { MeasureState, Measurement, PickedPoint } from './store';

const DOT_RADIUS_PX = 3.5;
/** Distance of a length label from its line, on screen. */
const LABEL_OFFSET_PX = 16;
const MARKER_RADIUS_PX = 5;
const MARKER_SNAPPED_RADIUS_PX = 7;
const CIRCLE_SEGMENTS = 96;
const ARC_SEGMENTS = 32;
/** Draw order of measurement helpers: after the parts, without depth test, so they stay visible. */
const RENDER_ORDER = 10;

export interface SurfacePick {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  snapped: boolean;
}

/**
 * The surface point under a client position: a part (viewport.pick) or a reference object, whichever is
 * nearer; snapped to the nearest corner of the hit triangle when it is within 10 px of the cursor.
 */
export function pickSurface(viewport: Viewport, clientX: number, clientY: number): SurfacePick | null {
  const part = viewport.pick(clientX, clientY);
  const ref = pickReference(viewport, clientX, clientY);
  let hit: { point: THREE.Vector3; normal: THREE.Vector3; face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] } | null = part;
  if (ref) {
    const ray = rayAt(viewport, clientX, clientY);
    const partDistance = part && ray ? ray.origin.distanceTo(part.point) : Number.POSITIVE_INFINITY;
    if (ref.distance < partDistance) hit = ref;
  }
  if (!hit) return null;
  const screen = hit.face.map((v) => viewport.project(v));
  const i = snapToVertex({ x: clientX, y: clientY }, screen);
  return { point: (i === null ? hit.point : hit.face[i]).clone(), normal: hit.normal.clone().normalize(), snapped: i !== null };
}

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

function viewKey(s: CoreState): string {
  return JSON.stringify(s.view);
}

export function attachMeasure({ viewport, store }: FeatureInitContext, measure: StoreApi<MeasureState> = measureStore): () => void {
  const accent = tokenColor('--pv-color-accent', '#2563eb');
  const snappedColor = tokenColor('--pv-color-success', '#1d7f3e');
  const lineMaterial = new THREE.LineBasicMaterial({ color: accent, depthTest: false, transparent: true });
  const dotMaterial = new THREE.MeshBasicMaterial({ color: accent, depthTest: false, transparent: true });
  const dotGeometry = new THREE.SphereGeometry(1, 16, 12);

  const root = new THREE.Group();
  root.name = 'pv-measure';
  viewport.overlay.add(root);

  /** Dots keep a constant size on screen; they are rescaled before each frame. */
  const dots = new Set<THREE.Mesh>();
  const makeDot = (p: THREE.Vector3, parent: THREE.Object3D) => {
    const dot = new THREE.Mesh(dotGeometry, dotMaterial);
    dot.position.copy(p);
    dot.renderOrder = RENDER_ORDER;
    dot.userData.radiusPx = DOT_RADIUS_PX;
    parent.add(dot);
    dots.add(dot);
    return dot;
  };
  const makeLine = (points: THREE.Vector3[], parent: THREE.Object3D, loop = false) => {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const line = loop ? new THREE.LineLoop(g, lineMaterial) : new THREE.Line(g, lineMaterial);
    line.renderOrder = RENDER_ORDER;
    parent.add(line);
    return line;
  };

  // --- Cursor marker ---------------------------------------------------------------------------
  const markerMaterial = new THREE.MeshBasicMaterial({ color: accent, depthTest: false, transparent: true, opacity: 0.85 });
  const marker = new THREE.Mesh(dotGeometry, markerMaterial);
  marker.name = 'pv-measure-marker';
  marker.renderOrder = RENDER_ORDER + 1;
  marker.visible = false;
  marker.userData.radiusPx = MARKER_RADIUS_PX;
  root.add(marker);
  dots.add(marker);
  const setMarker = (pick: SurfacePick | null) => {
    if (!pick) {
      if (marker.visible) {
        marker.visible = false;
        viewport.requestRender();
      }
      return;
    }
    marker.position.copy(pick.point);
    marker.visible = true;
    marker.userData.snapped = pick.snapped;
    marker.userData.radiusPx = pick.snapped ? MARKER_SNAPPED_RADIUS_PX : MARKER_RADIUS_PX;
    markerMaterial.color.copy(pick.snapped ? snappedColor : accent);
    viewport.requestRender();
  };

  /** Finished measurements; `line` is the segment a length label sits beside. */
  const drawn = new Map<number, { group: THREE.Group; label: SceneLabel; line?: [THREE.Vector3, THREE.Vector3] }>();

  const removeBeforeRender = viewport.onBeforeRender(() => {
    for (const dot of dots) {
      if (!dot.visible) continue;
      dot.updateWorldMatrix(true, false);
      const world = new THREE.Vector3().setFromMatrixPosition(dot.matrixWorld);
      dot.scale.setScalar(worldPerPixel(viewport, world) * (dot.userData.radiusPx as number));
    }
    placeLengthLabels();
  });

  // --- Pending points --------------------------------------------------------------------------
  const pendingGroup = new THREE.Group();
  pendingGroup.name = 'pv-measure-pending';
  root.add(pendingGroup);
  const syncPending = (pending: readonly PickedPoint[]) => {
    for (const child of [...pendingGroup.children]) {
      dots.delete(child as THREE.Mesh);
      child.removeFromParent();
      if (child instanceof THREE.Line) child.geometry.dispose();
    }
    pending.forEach((p, i) => {
      makeDot(v3(p.point), pendingGroup);
      if (i > 0) makeLine([v3(pending[i - 1].point), v3(p.point)], pendingGroup);
    });
    viewport.requestRender();
  };

  // --- Finished measurements -------------------------------------------------------------------
  const draw = (m: Measurement) => {
    const group = new THREE.Group();
    group.name = `pv-measurement-${m.id}`;
    group.userData.measurementId = m.id;
    let labelAt: THREE.Vector3;
    let line: [THREE.Vector3, THREE.Vector3] | undefined;
    let text: string;
    switch (m.mode) {
      case 'distance': {
        const [a, b] = m.points.map(v3);
        makeDot(a, group);
        makeDot(b, group);
        makeLine([a, b], group);
        labelAt = a.clone().lerp(b, 0.5);
        line = [a, b];
        text = formatMm(m.value);
        break;
      }
      case 'perpendicular': {
        const [a, b] = m.points.map(v3);
        const foot = v3(m.foot);
        makeDot(a, group);
        makeDot(b, group);
        makeLine([b, foot], group);
        labelAt = b.clone().lerp(foot, 0.5);
        line = [b, foot];
        text = formatMm(m.value);
        break;
      }
      case 'diameter': {
        const pts = m.points.map(v3);
        pts.forEach((p) => makeDot(p, group));
        const center = v3(m.center);
        const normal = v3(m.normal).normalize();
        const r = m.value / 2;
        const u = pts[0].clone().sub(center).normalize();
        const w = new THREE.Vector3().crossVectors(normal, u).normalize();
        const ring: THREE.Vector3[] = [];
        for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
          const t = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
          ring.push(center.clone().addScaledVector(u, r * Math.cos(t)).addScaledVector(w, r * Math.sin(t)));
        }
        makeLine(ring, group, true);
        makeLine([center.clone().addScaledVector(u, -r), center.clone().addScaledVector(u, r)], group);
        labelAt = center;
        text = `Ø ${formatMm(m.value)}`;
        break;
      }
      case 'angle': {
        const [a, vertex, b] = m.points.map(v3);
        makeDot(a, group);
        makeDot(vertex, group);
        makeDot(b, group);
        makeLine([a, vertex, b], group);
        const ua = a.clone().sub(vertex);
        const ub = b.clone().sub(vertex);
        const radius = Math.min(ua.length(), ub.length()) * 0.3;
        ua.normalize();
        ub.normalize();
        const arc: THREE.Vector3[] = [];
        const total = ua.angleTo(ub);
        const axis = new THREE.Vector3().crossVectors(ua, ub);
        if (axis.lengthSq() > 1e-12) {
          axis.normalize();
          for (let i = 0; i <= ARC_SEGMENTS; i++) {
            arc.push(vertex.clone().addScaledVector(ua.clone().applyAxisAngle(axis, (total * i) / ARC_SEGMENTS), radius));
          }
          makeLine(arc, group);
        }
        const bisector = ua.clone().add(ub);
        labelAt = bisector.lengthSq() > 1e-12 ? vertex.clone().addScaledVector(bisector.normalize(), radius * 1.6) : vertex.clone();
        text = formatDeg(m.value);
        break;
      }
    }
    // The label's text and anchor, so tests can tell this label from other features' labels.
    group.userData.label = { text, anchor: labelAt.toArray() };
    root.add(group);
    const label = viewport.createLabel(text);
    label.position.copy(labelAt);
    drawn.set(m.id, { group, label, line });
    placeLengthLabels();
  };

  /**
   * Moves each length label off its line, on screen, toward the middle of the visible parts. Other
   * labels (the dimension lines) sit outside the parts, so a label at the bare midpoint of an edge
   * would cover theirs. Only positions change, which needs no extra frame.
   */
  const placeLengthLabels = () => {
    if (drawn.size === 0) return;
    const box = viewport.getVisibleBox();
    const centre = viewport.project(box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()));
    const camera = viewport.camera;
    camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    for (const d of drawn.values()) {
      if (!d.line) continue;
      const [a, b] = d.line;
      const mid = a.clone().lerp(b, 0.5);
      const pa = viewport.project(a);
      const pb = viewport.project(b);
      const pm = viewport.project(mid);
      let nx = -(pb.y - pa.y);
      let ny = pb.x - pa.x;
      const len = Math.hypot(nx, ny);
      if (len < 1e-6) {
        nx = 0;
        ny = -1;
      } else {
        nx /= len;
        ny /= len;
      }
      if (nx * (centre.x - pm.x) + ny * (centre.y - pm.y) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const offset = worldPerPixel(viewport, mid) * LABEL_OFFSET_PX;
      // Screen y grows downward; the camera's up vector points up the screen.
      d.label.position.copy(mid).addScaledVector(right, nx * offset).addScaledVector(up, -ny * offset);
      (d.group.userData.label as { anchor: number[] }).anchor = d.label.position.toArray();
    }
  };

  const undraw = (id: number) => {
    const d = drawn.get(id);
    if (!d) return;
    drawn.delete(id);
    d.label.dispose();
    d.group.traverse((o) => {
      dots.delete(o as THREE.Mesh);
      if (o instanceof THREE.Line) o.geometry.dispose();
    });
    d.group.removeFromParent();
  };

  const syncMeasurements = (list: readonly Measurement[]) => {
    const ids = new Set(list.map((m) => m.id));
    for (const id of [...drawn.keys()]) if (!ids.has(id)) undraw(id);
    for (const m of list) if (!drawn.has(m.id)) draw(m);
    viewport.requestRender();
  };

  // --- Pointer input while the tool is held ----------------------------------------------------
  let down: PointerEvent | null = null;
  let hoverHandle: number | null = null;
  let hoverAt: { x: number; y: number } | null = null;
  let listening = false;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0) down = e;
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = down;
    down = null;
    if (!start || e.button !== 0 || !isClick(start, e)) return;
    const pick = pickSurface(viewport, e.clientX, e.clientY);
    if (!pick) return;
    setMarker(pick);
    measure.getState().addPoint({ point: pick.point.toArray() as Vec3, normal: pick.normal.toArray() as Vec3 });
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.buttons !== 0) return;
    hoverAt = { x: e.clientX, y: e.clientY };
    if (hoverHandle !== null) return;
    hoverHandle = requestAnimationFrame(() => {
      hoverHandle = null;
      if (!listening || !hoverAt) return;
      setMarker(pickSurface(viewport, hoverAt.x, hoverAt.y));
    });
  };
  const onPointerLeave = () => {
    hoverAt = null;
    setMarker(null);
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    const el = viewport.domElement;
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerleave', onPointerLeave);
  };
  const release = () => {
    if (listening) {
      listening = false;
      const el = viewport.domElement;
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerleave', onPointerLeave);
    }
    if (hoverHandle !== null) cancelAnimationFrame(hoverHandle);
    hoverHandle = null;
    hoverAt = null;
    down = null;
    setMarker(null);
    measure.getState().clearPending();
  };

  if (store.getState().tool === 'measure') listen();
  syncMeasurements(measure.getState().measurements);
  syncPending(measure.getState().pending);

  const unsubscribeCore = store.subscribe((s, prev) => {
    if (s.tool !== prev.tool) {
      if (s.tool === 'measure') listen();
      else if (prev.tool === 'measure') release();
    }
    const m = measure.getState();
    if (s.model !== prev.model) {
      m.clearAll();
      m.setNotice(null);
    } else if (viewKey(s) !== viewKey(prev) || s.assemblyOverride !== prev.assemblyOverride) {
      // The points were picked on the parts where they stood; once the parts move they mean nothing.
      if (m.measurements.length > 0 || m.pending.length > 0) {
        m.clearAll();
        m.setNotice(MOVED_NOTICE);
      }
    }
  });
  const unsubscribeMeasure = measure.subscribe((s, prev) => {
    if (s.measurements !== prev.measurements) syncMeasurements(s.measurements);
    if (s.pending !== prev.pending) syncPending(s.pending);
  });

  return () => {
    unsubscribeCore();
    unsubscribeMeasure();
    release();
    removeBeforeRender();
    for (const id of [...drawn.keys()]) undraw(id);
    syncPending([]);
    disposeTree(root);
    lineMaterial.dispose();
    dotMaterial.dispose();
    dotGeometry.dispose();
    viewport.requestRender();
  };
}
