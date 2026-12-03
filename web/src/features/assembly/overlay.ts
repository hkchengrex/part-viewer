// What a step shows in the scene: its parts highlighted, and for each of them a dashed line with an
// arrowhead from where the declared approach starts (progress 0) to where the part is seated
// (progress 1). Both ends come from the resolver, so the line follows the current explode and state.

import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { StoreApi } from 'zustand';
import { resolvePoses } from '@shared/poses';
import type { Assembly, Model, Vec3, ViewState } from '@shared/types';
import type { CoreState } from '../../contract/store';
import type { Viewport } from '../../contract/viewport';
import { stepCount } from './logic';

export const HIGHLIGHT_SOURCE = 'assembly';

export interface ApproachSegment {
  partId: string;
  /** Centre of the part's stored box at the start of the step. */
  start: Vec3;
  /** Centre of the part's stored box when seated. */
  end: Vec3;
}

/** The index of the active step, or null outside step mode or past the last step. */
export function activeStep(assembly: Assembly | null, view: ViewState): number | null {
  if (!view.step) return null;
  const index = Math.floor(view.step.index);
  return index >= 0 && index < stepCount(assembly) ? index : null;
}

/** The parts of the active step that exist in the model. */
export function activeStepParts(model: Model | null, assembly: Assembly | null, view: ViewState): string[] {
  const index = activeStep(assembly, view);
  if (!model || index === null) return [];
  const ids = new Set(model.parts.map((p) => p.id));
  return assembly!.steps![index].parts.filter((id) => ids.has(id));
}

/**
 * Whether the approach cue of the active step is shown: only while its parts are on their way
 * (progress below 1, which includes the start of the step and any scrubbed position) and only in the
 * plain assembled-or-state view (explode 0). A seated step shows no cue, so nothing lingers after
 * playback ends, and an exploded view never shows arrows that point at where parts were.
 */
export function showsApproachCue(assembly: Assembly | null, view: ViewState): boolean {
  return activeStep(assembly, view) !== null && view.step!.progress < 1 && !(view.explode > 0);
}

/** One segment per part of the active step that moves during it, while the cue is shown. */
export function approachSegments(model: Model, assembly: Assembly | null, view: ViewState): ApproachSegment[] {
  const index = activeStep(assembly, view);
  if (index === null || !showsApproachCue(assembly, view)) return [];
  const parts = new Set(activeStepParts(model, assembly, view));
  const at = (progress: number) => resolvePoses(model, assembly, { ...view, step: { index, progress } });
  const start = at(0);
  const end = at(1);
  const out: ApproachSegment[] = [];
  const m = new THREE.Matrix4();
  for (const part of model.parts) {
    if (!parts.has(part.id)) continue;
    const centre = new THREE.Vector3(
      (part.bbox.min[0] + part.bbox.max[0]) / 2,
      (part.bbox.min[1] + part.bbox.max[1]) / 2,
      (part.bbox.min[2] + part.bbox.max[2]) / 2,
    );
    const a = centre.clone().applyMatrix4(m.fromArray(start.get(part.id)!.matrix));
    const b = centre.clone().applyMatrix4(m.fromArray(end.get(part.id)!.matrix));
    if (a.distanceTo(b) < 1e-6) continue;
    out.push({ partId: part.id, start: a.toArray() as Vec3, end: b.toArray() as Vec3 });
  }
  return out;
}

/** The accent colour of the design tokens. */
function accentColor(): THREE.Color {
  const value = typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--pv-color-accent').trim() : '';
  // '#2563eb' is the token's own value, used where the stylesheet is not loaded (unit tests).
  return new THREE.Color(value || '#2563eb');
}

const LINE_WIDTH_PX = 3;

/** Draws approach lines under `viewport.overlay` and keeps the step highlight; returns a disposer. */
export function attachApproachOverlay({ viewport, store }: { viewport: Viewport; store: StoreApi<CoreState> }): () => void {
  const group = new THREE.Group();
  group.name = 'assembly-approach';
  viewport.overlay.add(group);
  const color = accentColor();
  const lineMaterial = new LineMaterial({ color: color.getHex(), linewidth: LINE_WIDTH_PX, dashed: true, depthTest: false, transparent: true });
  const headMaterial = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
  const headGeometry = new THREE.ConeGeometry(0.4, 1, 16);

  let highlighted: string[] = [];
  let key = '';

  const clearLines = () => {
    for (const child of [...group.children]) {
      child.removeFromParent();
      if (child instanceof Line2) child.geometry.dispose();
    }
  };

  const update = (s: CoreState) => {
    const assembly = s.effectiveAssembly();
    const parts = s.model ? activeStepParts(s.model, assembly, s.view) : [];
    if (parts.join('\n') !== highlighted.join('\n')) {
      highlighted = parts;
      viewport.setHighlight(HIGHLIGHT_SOURCE, parts);
      viewport.requestRender();
    }
    // The ends do not depend on the step's progress, so the lines are rebuilt only when what they
    // depend on changes (including whether the cue is shown at all), not on every animation frame.
    const v = s.view;
    const nextKey = s.model
      ? JSON.stringify([s.model.id, activeStep(assembly, v), showsApproachCue(assembly, v), v.explode, v.stateId, v.stateBlend ?? null, assembly?.steps?.[activeStep(assembly, v) ?? -1] ?? null, assembly?.explode ?? null, assembly?.states ?? null, assembly?.placements ?? null])
      : '';
    if (nextKey === key) return;
    key = nextKey;
    clearLines();
    if (s.model) {
      const diag = new THREE.Vector3(...s.model.bbox.max).sub(new THREE.Vector3(...s.model.bbox.min)).length();
      for (const seg of approachSegments(s.model, assembly, v)) {
        const a = new THREE.Vector3(...seg.start);
        const b = new THREE.Vector3(...seg.end);
        const length = a.distanceTo(b);
        const dir = b.clone().sub(a).normalize();
        const head = Math.min(length * 0.3, Math.max(diag * 0.03, length * 0.12));
        const tail = b.clone().addScaledVector(dir, -head);
        const geometry = new LineGeometry();
        geometry.setPositions([a.x, a.y, a.z, tail.x, tail.y, tail.z]);
        const line = new Line2(geometry, lineMaterial);
        line.computeLineDistances();
        line.renderOrder = 1000;
        line.name = `approach:${seg.partId}`;
        line.userData.partId = seg.partId;
        const cone = new THREE.Mesh(headGeometry, headMaterial);
        cone.scale.set(head, head, head);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        cone.position.copy(b).addScaledVector(dir, -head / 2);
        cone.renderOrder = 1000;
        cone.name = `approach-head:${seg.partId}`;
        group.add(line, cone);
      }
      const dash = Math.max(diag * 0.012, 0.2);
      lineMaterial.dashSize = dash * 2;
      lineMaterial.gapSize = dash;
    }
    viewport.requestRender();
  };

  update(store.getState());
  const unsubscribe = store.subscribe((s) => update(s));
  return () => {
    unsubscribe();
    clearLines();
    group.removeFromParent();
    lineMaterial.dispose();
    headMaterial.dispose();
    headGeometry.dispose();
    if (highlighted.length > 0) viewport.setHighlight(HIGHLIGHT_SOURCE, []);
    viewport.requestRender();
  };
}
