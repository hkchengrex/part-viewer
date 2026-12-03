// Text labels in the scene (Viewport.createLabel): one CSS2DRenderer for every label. The renderer
// hides a label whose anchor is behind the camera or outside the depth range; after it has placed the
// labels, each visible one is moved to whole pixels so its text stays crisp.
//
// The layer also tells where the labels are on the screen (LabelLayout, reached with labelLayout()):
// the rectangles of the labels drawn in the last frame, and where a label would be drawn now. Sizes are
// measured once after the text changes, all in one pass, so a frame forces layout at most once. When
// the drawn rectangles changed, render() reports it, and the viewport draws one more frame, so a feature
// that reacts to other labels (the grid numbers give way to them) settles without flicker.

import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { SceneLabel } from '../contract/viewport';

interface LabelEntry {
  handle: SceneLabel;
  object: CSS2DObject;
  element: HTMLDivElement;
  /** Measured size, or null when the text changed since. */
  size: { w: number; h: number } | null;
  /** Where it was drawn in the last frame (layer pixels), or null when it was not drawn. */
  rect: LabelRect | null;
}

/** A label's box on the screen, in pixels from the top left corner of the viewport. */
export interface LabelRect {
  label: SceneLabel;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where scene labels are on the screen. */
export interface LabelLayout {
  /** Every label drawn in the last frame, with its box. */
  drawn(): LabelRect[];
  /**
   * Where `label` would be drawn with the current camera, shown or not: its measured size, or `estimate`
   * while it has never been drawn. Null for a label of another viewport, or behind the camera.
   */
  rectNow(label: SceneLabel, estimate: { w: number; h: number }): LabelRect | null;
}

const layouts = new WeakMap<object, LabelLayout>();

/** The label layout of a core viewport; undefined for any other Viewport (a test double). */
export function labelLayout(viewport: object): LabelLayout | undefined {
  return layouts.get(viewport);
}

export function registerLabelLayout(viewport: object, layout: LabelLayout): void {
  layouts.set(viewport, layout);
}

const _v = new THREE.Vector3();

export class LabelLayer {
  private readonly renderer = new CSS2DRenderer();
  private readonly entries = new Set<LabelEntry>();
  private readonly byHandle = new Map<SceneLabel, LabelEntry>();
  private width = 1;
  private height = 1;
  /** The camera labels are placed with; the viewport's current camera. */
  cameraSource: (() => THREE.Camera) | null = null;

  constructor() {
    const el = this.renderer.domElement;
    Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none', overflow: 'hidden' });
    el.className = 'pv-viewport-labels';
  }

  get domElement(): HTMLElement {
    return this.renderer.domElement;
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height);
  }

  create(parent: THREE.Object3D, text: string, onChange: () => void): SceneLabel {
    const element = document.createElement('div');
    element.className = 'pv-scene-label';
    element.textContent = text;
    const object = new CSS2DObject(element);
    object.name = 'label';
    let disposed = false;
    const handle: SceneLabel = {
      position: object.position,
      setText: (t: string) => {
        if (disposed || element.textContent === t) return;
        element.textContent = t;
        entry.size = null;
        onChange();
      },
      setVisible: (v: boolean) => {
        if (disposed || object.visible === v) return;
        object.visible = v;
        onChange();
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        this.entries.delete(entry);
        this.byHandle.delete(handle);
        object.removeFromParent();
        element.remove();
        onChange();
      },
    };
    const entry: LabelEntry = { handle, object, element, size: null, rect: null };
    this.entries.add(entry);
    this.byHandle.set(handle, entry);
    parent.add(object);
    onChange();
    return handle;
  }

  /** Where scene labels are on the screen. */
  readonly layout: LabelLayout = {
    drawn: () => {
      const out: LabelRect[] = [];
      for (const e of this.entries) if (e.rect) out.push(e.rect);
      return out;
    },
    rectNow: (label, estimate) => {
      const entry = this.byHandle.get(label);
      const camera = this.cameraSource?.();
      if (!entry || !camera) return null;
      camera.updateMatrixWorld();
      entry.object.updateWorldMatrix(true, false);
      _v.setFromMatrixPosition(entry.object.matrixWorld).project(camera);
      if (_v.z > 1 || _v.z < -1) return null;
      const { w, h } = entry.size ?? estimate;
      return { label, x: Math.round(((_v.x + 1) / 2) * this.width - w / 2), y: Math.round(((1 - _v.y) / 2) * this.height - h / 2), width: w, height: h };
    },
  };

  /** Draws the labels; true when the drawn rectangles differ from the last frame's. */
  render(scene: THREE.Scene, camera: THREE.Camera): boolean {
    this.renderer.render(scene, camera);
    const drawn: LabelEntry[] = [];
    for (const entry of this.entries) {
      if (entry.element.style.display === 'none' || !entry.element.isConnected) continue;
      drawn.push(entry);
    }
    // Measure first, all in one pass, then write: at most one forced layout per frame.
    for (const entry of drawn) if (!entry.size) entry.size = { w: entry.element.offsetWidth, h: entry.element.offsetHeight };
    let changed = false;
    const shown = new Set(drawn);
    for (const entry of this.entries) {
      if (shown.has(entry)) continue;
      if (entry.rect) changed = true;
      entry.rect = null;
    }
    for (const entry of drawn) {
      const { w, h } = entry.size!;
      _v.setFromMatrixPosition(entry.object.matrixWorld).project(camera);
      const x = Math.round(((_v.x + 1) / 2) * this.width - w / 2);
      const y = Math.round(((1 - _v.y) / 2) * this.height - h / 2);
      entry.element.style.transform = `translate(${x}px, ${y}px)`;
      const r = entry.rect;
      if (!r || r.x !== x || r.y !== y || r.width !== w || r.height !== h) {
        changed = true;
        entry.rect = { label: entry.handle, x, y, width: w, height: h };
      }
    }
    return changed;
  }

  dispose(): void {
    for (const entry of this.entries) {
      entry.object.removeFromParent();
      entry.element.remove();
    }
    this.entries.clear();
    this.byHandle.clear();
    this.renderer.domElement.remove();
  }
}
