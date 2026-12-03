// The grid and the dimension lines, as overlay objects of the viewport. The grid is laid out once per
// model, under all its parts in their assembled pose, and stays put when parts move. The dimension lines
// are placed before every frame, around the selected part or else the visible parts in their current
// poses, on the sides of the box that face the camera.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import { formatMm, formatNumber } from '@shared/format';
import type { FeatureInitContext } from '../../contract/feature';
import type { SceneLabel, Viewport } from '../../contract/viewport';
import type { CoreState } from '../../contract/store';
import { labelLayout } from '../../core/labels';
import { DEFAULT_GRID, declutterLabels, declutterRects, dimensionOffset, gridLayout, labelSize, placeDimensions, steps } from './layout';
import type { BoxLike, GridLayout, ScreenRect, Vec3 } from './layout';
import { displayStore } from './store';
import type { DisplayState } from './store';

export const GRID_NAME = 'dimensions:grid';
export const LINES_NAME = 'dimensions:lines';

function cssColor(name: string, fallback: string): THREE.Color {
  let v = '';
  if (typeof getComputedStyle !== 'undefined') v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  try {
    return new THREE.Color(v || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

const _back = new THREE.Vector3();
/** Unit vector from the scene toward the camera. */
function backOf(camera: THREE.Camera): THREE.Vector3 {
  return _back.set(0, 0, 1).applyQuaternion(camera.quaternion);
}

function toBoxLike(b: THREE.Box3): BoxLike {
  return { min: b.min.toArray() as Vec3, max: b.max.toArray() as Vec3 };
}

class Grid {
  readonly group = new THREE.Group();
  private readonly minorMaterial: THREE.LineBasicMaterial;
  private readonly majorMaterial: THREE.LineBasicMaterial;
  private lines: THREE.LineSegments[] = [];
  private labels: { label: SceneLabel; at: THREE.Vector3; axis: 'x' | 'y'; text: string; shown: boolean }[] = [];
  private visible = true;
  private key: string | null = null;

  constructor(private readonly viewport: Viewport) {
    this.group.name = GRID_NAME;
    // Drawn first and without depth writes: it never hides a part, also one moved below the grid plane.
    const common = { depthWrite: false, transparent: false } as const;
    this.minorMaterial = new THREE.LineBasicMaterial({ color: cssColor('--pv-color-border', '#d5d9df'), ...common });
    this.majorMaterial = new THREE.LineBasicMaterial({ color: cssColor('--pv-color-border-strong', '#b9bfc8'), ...common });
  }

  /** Lays the grid out again when `key` (the model) changed. */
  set(key: string, layout: GridLayout, visible: boolean): void {
    if (key === this.key) return;
    this.key = key;
    this.clear();
    const { minX, maxX, minY, maxY, z, minor, major } = layout;
    const isMajor = (v: number) => Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const minorPts: number[] = [];
    const majorPts: number[] = [];
    for (const x of steps(minX, maxX, minor)) (isMajor(x) ? majorPts : minorPts).push(x, minY, z, x, maxY, z);
    for (const y of steps(minY, maxY, minor)) (isMajor(y) ? majorPts : minorPts).push(minX, y, z, maxX, y, z);
    for (const [pts, material, order] of [
      [minorPts, this.minorMaterial, -2],
      [majorPts, this.majorMaterial, -1],
    ] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const line = new THREE.LineSegments(g, material);
      line.renderOrder = order;
      line.raycast = () => {};
      this.group.add(line);
      this.lines.push(line);
    }
    // Major lines labelled along the front edge (x values) and the right edge (y values).
    const gap = Math.max(major * 0.3, minor * 2);
    for (const x of steps(minX, maxX, major)) this.addLabel(formatNumber(x), [x, minY - gap, z], 'x');
    for (const y of steps(minY, maxY, major)) this.addLabel(formatNumber(y), [maxX + gap, y, z], 'y');
    this.group.userData.layout = { ...layout };
    this.setVisible(visible);
  }

  private addLabel(text: string, at: Vec3, axis: 'x' | 'y'): void {
    const label = this.viewport.createLabel(text);
    label.position.set(...at);
    this.labels.push({ label, at: new THREE.Vector3(...at), axis, text, shown: true });
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.group.visible = v;
    for (const l of this.labels) l.label.setVisible(v && l.shown);
  }

  /**
   * Hides the grid labels of an edge seen end on (`back`: unit vector toward the camera), which pile up,
   * and those that would overlap any other label on the screen (the dimension labels in `dims`, the
   * labels of every other feature) or a grid label kept before them. Grid numbers are the least
   * important labels, so they give way. Other features' labels are taken where they were drawn in the
   * last frame (the viewport draws one more frame when they moved); nothing toggles while nothing moves.
   * `own` are this feature's other label handles: they count only through `dims`.
   */
  declutter(dims: { label: SceneLabel; at: THREE.Vector3; text: string }[], own: ReadonlySet<SceneLabel>, back: THREE.Vector3): void {
    const endOn = { x: Math.abs(back.x) > 0.9, y: Math.abs(back.y) > 0.9 };
    const candidates = this.labels.filter((l) => !endOn[l.axis]);
    const layout = labelLayout(this.viewport);
    let keep: boolean[];
    if (layout) {
      const mine = new Set<SceneLabel>(own);
      for (const l of this.labels) mine.add(l.label);
      const fixed: ScreenRect[] = [];
      for (const d of dims) {
        const r = layout.rectNow(d.label, labelSize(d.text));
        if (r) fixed.push(r);
      }
      for (const r of layout.drawn()) if (!mine.has(r.label)) fixed.push(r);
      keep = declutterRects(
        fixed,
        candidates.map((l) => layout.rectNow(l.label, labelSize(l.text))),
      );
    } else {
      // A viewport without a label layout (a test double): estimated boxes, dimension labels only.
      keep = declutterLabels(
        dims.map((d) => ({ ...this.viewport.project(d.at), text: d.text })),
        candidates.map((l) => ({ ...this.viewport.project(l.at), text: l.text })),
      );
    }
    for (const l of this.labels) l.shown = false;
    candidates.forEach((l, i) => (l.shown = keep[i]));
    for (const l of this.labels) l.label.setVisible(this.visible && l.shown);
  }

  private clear(): void {
    for (const l of this.lines) {
      l.removeFromParent();
      l.geometry.dispose();
    }
    for (const l of this.labels) l.label.dispose();
    this.lines = [];
    this.labels = [];
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.minorMaterial.dispose();
    this.majorMaterial.dispose();
  }
}

/** 3 dimension lines and 2 ticks for each: 9 segments. */
const SEGMENTS = 9;

class DimensionLines {
  readonly lines: THREE.LineSegments;
  private readonly positions = new Float32Array(SEGMENTS * 2 * 3);
  readonly labels: SceneLabel[];
  private readonly back = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  constructor(viewport: Viewport) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.lines = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ color: cssColor('--pv-color-text-muted', '#5a6270'), depthTest: false, depthWrite: false, transparent: true, opacity: 0.9 }),
    );
    this.lines.name = LINES_NAME;
    this.lines.renderOrder = 10;
    this.lines.frustumCulled = false;
    this.lines.raycast = () => {};
    this.labels = [0, 1, 2].map(() => viewport.createLabel(''));
    this.hide();
  }

  hide(): void {
    this.lines.visible = false;
    for (const l of this.labels) l.setVisible(false);
  }

  /** Places the lines around `box` as seen by `camera`; returns the shown labels (world position and text). */
  place(box: THREE.Box3, camera: THREE.Camera): { label: SceneLabel; at: THREE.Vector3; text: string }[] {
    this.back.set(0, 0, 1).applyQuaternion(camera.quaternion);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const b = toBoxLike(box);
    const offset = dimensionOffset(b);
    const dims = placeDimensions(b, { back: this.back.toArray() as Vec3, right: this.right.toArray() as Vec3 }, offset);
    const p = this.positions;
    let i = 0;
    const put = (v: Vec3) => {
      p[i++] = v[0];
      p[i++] = v[1];
      p[i++] = v[2];
    };
    const along = (v: Vec3, d: Vec3, s: number): Vec3 => [v[0] + d[0] * s, v[1] + d[1] * s, v[2] + d[2] * s];
    dims.forEach((d, k) => {
      if (d.visible) {
        put(d.start);
        put(d.end);
        // Ticks run from the box to just past the line.
        for (const end of [d.start, d.end]) {
          put(along(end, d.out, -offset * 0.85));
          put(along(end, d.out, offset * 0.35));
        }
      } else {
        for (let n = 0; n < 6; n++) put(d.start);
      }
      const label = this.labels[k];
      label.position.set(...d.label);
      label.setText(formatMm(d.length));
      label.setVisible(d.visible);
    });
    const attr = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.lines.geometry.computeBoundingBox();
    this.lines.geometry.computeBoundingSphere();
    this.lines.visible = true;
    return dims.flatMap((d, k) => (d.visible ? [{ label: this.labels[k], at: new THREE.Vector3(...d.label), text: formatMm(d.length) }] : []));
  }

  dispose(): void {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    (this.lines.material as THREE.Material).dispose();
    for (const l of this.labels) l.dispose();
  }
}

/** The box the grid covers: every part, hidden or not, in its current pose (assembled when it opens). */
function allPartsBox(viewport: Viewport, state: CoreState): THREE.Box3 {
  const box = new THREE.Box3();
  for (const p of state.model?.parts ?? []) box.union(viewport.getPartBox(p.id));
  return box;
}

export function attachDimensions(
  { viewport, store }: FeatureInitContext,
  display: StoreApi<DisplayState> = displayStore,
): () => void {
  const root = new THREE.Group();
  root.name = 'dimensions';
  viewport.overlay.add(root);
  const grid = new Grid(viewport);
  const dims = new DimensionLines(viewport);
  const dimHandles: ReadonlySet<SceneLabel> = new Set(dims.labels);
  root.add(grid.group, dims.lines);

  const layoutGrid = (s: CoreState) => {
    const show = display.getState().grid;
    if (s.model && s.status === 'ready') {
      const box = allPartsBox(viewport, s);
      if (!box.isEmpty()) {
        grid.set(`model:${s.model.id}:${s.model.fingerprint}`, gridLayout(toBoxLike(box)), show);
        return;
      }
    }
    if (!s.model) grid.set('default', DEFAULT_GRID, show);
  };
  layoutGrid(store.getState());

  const unsubscribeCore = store.subscribe((s, prev) => {
    if (s.model !== prev.model || s.status !== prev.status) {
      layoutGrid(s);
      viewport.requestRender();
    }
  });
  const unsubscribeDisplay = display.subscribe((d, prev) => {
    if (d.grid !== prev.grid) grid.setVisible(d.grid);
    if (d.dimensions !== prev.dimensions && !d.dimensions) dims.hide();
    viewport.requestRender();
  });

  const removeBeforeRender = viewport.onBeforeRender(() => {
    const s = store.getState();
    if (!display.getState().dimensions || !s.model || s.status !== 'ready') {
      dims.hide();
      grid.declutter([], dimHandles, backOf(viewport.camera));
      return;
    }
    const selected = s.selected ? viewport.getPart(s.selected) : undefined;
    const box = selected && selected.group.visible ? viewport.getPartBox(s.selected!) : viewport.getVisibleBox();
    if (box.isEmpty()) {
      dims.hide();
      grid.declutter([], dimHandles, backOf(viewport.camera));
      return;
    }
    const shown = dims.place(box, viewport.camera);
    grid.declutter(shown, dimHandles, backOf(viewport.camera));
  });

  return () => {
    removeBeforeRender();
    unsubscribeCore();
    unsubscribeDisplay();
    grid.dispose();
    dims.dispose();
    root.removeFromParent();
    viewport.requestRender();
  };
}
