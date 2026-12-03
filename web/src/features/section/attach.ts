// Viewport work of the section plane: one clipping plane through the viewport, and a thin outline
// rectangle under the overlay showing where it cuts. Never takes `tool`.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import type { FeatureInitContext } from '../../contract/feature';
import type { CoreState } from '../../contract/store';
import { disposeTree, tokenColor } from '../measure/scene';
import { sectionStore } from './store';
import type { SectionAxis, SectionState } from './store';

const AXIS_INDEX: Record<SectionAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
/** The outline is this much larger than the visible box on each side, relative to the box size. */
const OUTLINE_MARGIN = 0.08;

/** The clipping plane: keeps the - side of the axis, or the + side when flipped. */
export function sectionPlane(axis: SectionAxis, position: number, flipped: boolean): THREE.Plane {
  const n = new THREE.Vector3();
  n.setComponent(AXIS_INDEX[axis], flipped ? 1 : -1);
  return new THREE.Plane(n, flipped ? -position : position);
}

/** The four corners of the outline rectangle in the plane, around `box`. */
export function outlineCorners(axis: SectionAxis, position: number, box: THREE.Box3): THREE.Vector3[] {
  const a = AXIS_INDEX[axis];
  const [u, v] = ([0, 1, 2] as const).filter((i) => i !== a);
  const size = box.getSize(new THREE.Vector3());
  const pad = Math.max(size.getComponent(u), size.getComponent(v), 1) * OUTLINE_MARGIN;
  const corner = (cu: number, cv: number) => {
    const p = new THREE.Vector3();
    p.setComponent(a, position);
    p.setComponent(u, cu);
    p.setComponent(v, cv);
    return p;
  };
  const u0 = box.min.getComponent(u) - pad;
  const u1 = box.max.getComponent(u) + pad;
  const v0 = box.min.getComponent(v) - pad;
  const v1 = box.max.getComponent(v) + pad;
  return [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)];
}

export function attachSection({ viewport, store }: FeatureInitContext, section: StoreApi<SectionState> = sectionStore): () => void {
  const material = new THREE.LineBasicMaterial({ color: tokenColor('--pv-color-accent', '#2563eb'), transparent: true, opacity: 0.9 });
  let outline: THREE.LineLoop | null = null;
  let clipping = false;

  const visibleBox = () => {
    const box = viewport.getVisibleBox();
    return box.isEmpty() ? null : box;
  };

  const computeRange = () => {
    const box = store.getState().model ? visibleBox() : null;
    if (!box) return null;
    const i = AXIS_INDEX[section.getState().axis];
    return { min: box.min.getComponent(i), max: box.max.getComponent(i) };
  };

  const removeOutline = () => {
    if (!outline) return;
    disposeTree(outline);
    outline = null;
  };

  const apply = () => {
    const s = section.getState();
    const box = visibleBox();
    removeOutline();
    if (!s.enabled || !store.getState().model) {
      if (clipping) {
        clipping = false;
        viewport.setClipping([]);
      }
      viewport.requestRender();
      return;
    }
    clipping = true;
    viewport.setClipping([sectionPlane(s.axis, s.position, s.flipped)]);
    if (box) {
      // A cloned material per outline keeps disposeTree from disposing the shared one.
      outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outlineCorners(s.axis, s.position, box)), material.clone());
      outline.name = 'pv-section-outline';
      viewport.overlay.add(outline);
    }
    viewport.requestRender();
  };

  const updateRange = () => section.getState().setRange(computeRange());

  updateRange();
  apply();

  const unsubscribeSection = section.subscribe((s, prev) => {
    if (s.axis !== prev.axis) {
      const range = computeRange();
      s.setRange(range);
      if (range) s.setPosition((range.min + range.max) / 2);
      return; // setPosition notifies again and applies
    }
    if (s.enabled !== prev.enabled || s.position !== prev.position || s.flipped !== prev.flipped) apply();
  });

  const moved = (s: CoreState, prev: CoreState) =>
    s.model !== prev.model ||
    s.status !== prev.status ||
    s.view !== prev.view ||
    s.assemblyOverride !== prev.assemblyOverride ||
    s.hidden !== prev.hidden ||
    s.isolated !== prev.isolated;

  const unsubscribeCore = store.subscribe((s, prev) => {
    if (s.model !== prev.model && section.getState().enabled) section.getState().setEnabled(false);
    if (!moved(s, prev)) return;
    updateRange();
    if (section.getState().enabled) apply();
  });

  return () => {
    unsubscribeSection();
    unsubscribeCore();
    removeOutline();
    if (clipping) viewport.setClipping([]);
    material.dispose();
    viewport.requestRender();
  };
}
