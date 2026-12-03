// An in-memory Viewport for unit tests (contracts section 10). A headless Three.js scene with one group
// per part (a box the size of the part's bbox, in stored coordinates, posed by resolvePoses when a store
// is attached), every call recorded, `pick` scripted by the test, and `animate` driven by the test
// (synchronously, including abort). Nothing is drawn.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import { resolvePoses } from '@shared/poses';
import type { Model } from '@shared/types';
import type { CoreState } from '../contract/store';
import type { AnimateOptions, PickResult, Projection, SceneLabel, StandardView, Viewport } from '../contract/viewport';

export interface FakeViewportOptions {
  /** When given, parts follow the store's model, poses, hidden and isolated parts. */
  store?: StoreApi<CoreState>;
  /** A model to build parts for when there is no store. */
  model?: Model;
  /** Size of the virtual canvas in px, which starts at client (0, 0). Default 1000 x 700. */
  width?: number;
  height?: number;
}

export interface FakeLabel extends SceneLabel {
  text: string;
  visible: boolean;
  disposed: boolean;
}

export interface FakeAnimation {
  durationMs: number;
  /** Time advanced so far, in ms. */
  elapsed: number;
  /** Every t passed to onUpdate. */
  values: number[];
  aborted: boolean;
  done: boolean;
}

interface RunningAnimation extends FakeAnimation {
  onUpdate: (t: number) => void;
  resolve: () => void;
  reject: (e: unknown) => void;
  cleanup: () => void;
}

export interface RecordedViewportCall {
  method: string;
  args: unknown[];
}

const VIEW_DIRECTIONS: Record<StandardView, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1, 1).normalize(),
  front: new THREE.Vector3(0, -1, 0),
  back: new THREE.Vector3(0, 1, 0),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, -1e-4, 1).normalize(),
  bottom: new THREE.Vector3(0, -1e-4, -1).normalize(),
};

function createDomElement(): HTMLElement {
  if (typeof document !== 'undefined') return document.createElement('div');
  return new EventTarget() as unknown as HTMLElement;
}

export class FakeViewport implements Viewport {
  readonly domElement: HTMLElement = createDomElement();
  readonly scene = new THREE.Scene();
  readonly overlay = new THREE.Group();
  readonly partsRoot = new THREE.Group();
  /** Every Viewport method called, in order (getters excluded). */
  readonly calls: RecordedViewportCall[] = [];
  /** Highlight sets by source, as last set. */
  readonly highlights = new Map<string, string[]>();
  readonly labels: FakeLabel[] = [];
  /** Animations started, in order, with what they received. */
  readonly animations: FakeAnimation[] = [];
  clipping: THREE.Plane[] = [];
  orbitEnabled = true;
  renderRequests = 0;
  framesRendered = 0;
  lastView: StandardView | null = null;
  lastFit: THREE.Box3 | null = null;
  readonly width: number;
  readonly height: number;

  private readonly perspective: THREE.PerspectiveCamera;
  private readonly orthographic: THREE.OrthographicCamera;
  private projection: Projection = 'perspective';
  private readonly running = new Set<RunningAnimation>();
  private readonly beforeRender = new Set<() => void>();
  private readonly groups = new Map<string, { group: THREE.Group; mesh: THREE.Mesh }>();
  private readonly drawn = new Set<string>();
  private pickScript: PickResult | null | ((x: number, y: number) => PickResult | null) = null;
  private unsubscribe: (() => void) | null = null;

  constructor(opts: FakeViewportOptions = {}) {
    this.width = opts.width ?? 1000;
    this.height = opts.height ?? 700;
    this.perspective = new THREE.PerspectiveCamera(40, this.width / this.height, 0.1, 10000);
    this.orthographic = new THREE.OrthographicCamera(-100 * (this.width / this.height), 100 * (this.width / this.height), 100, -100, -10000, 10000);
    for (const cam of [this.perspective, this.orthographic]) {
      cam.up.set(0, 0, 1);
      cam.position.set(200, -200, 200);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
    }
    this.partsRoot.name = 'parts';
    this.overlay.name = 'overlay';
    this.scene.add(this.partsRoot, this.overlay);
    if (opts.store) this.attach(opts.store);
    else if (opts.model) this.buildParts(opts.model);
  }

  // --- Test controls ------------------------------------------------------------------------

  /** What `pick` returns: a fixed result, null, or a function of the client coordinates. */
  setPickResult(result: PickResult | null | ((x: number, y: number) => PickResult | null)): void {
    this.pickScript = result;
  }

  /** Advances every running animation by `ms` (t is linear in the fake), calling onUpdate synchronously, then renders one frame. */
  advance(ms: number): void {
    for (const a of [...this.running]) {
      if (!this.running.has(a)) continue;
      a.elapsed += ms;
      const t = a.durationMs <= 0 ? 1 : Math.min(1, a.elapsed / a.durationMs);
      this.update(a, t);
    }
    this.renderFrame();
  }

  /** Runs every running animation to t = 1. */
  finishAnimations(): void {
    for (const a of [...this.running]) if (this.running.has(a)) this.update(a, 1);
    this.renderFrame();
  }

  /** Aborts every running animation, as opening, reloading or closing a model does. */
  abortAll(): void {
    for (const a of [...this.running]) this.abortOne(a);
  }

  /** Number of animations still running. */
  get runningAnimations(): number {
    return this.running.size;
  }

  /** Runs the onBeforeRender callbacks once, as a rendered frame would. */
  renderFrame(): void {
    this.framesRendered++;
    for (const cb of [...this.beforeRender]) cb();
  }

  /** Calls recorded for one method. */
  callsTo(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }

  /** Whether a part is drawn (resolver visibility, hidden, isolated). */
  isDrawn(partId: string): boolean {
    return this.drawn.has(partId);
  }

  /** Builds parts for a model (without a store, poses stay at identity). */
  buildParts(model: Model): void {
    for (const { group, mesh } of this.groups.values()) {
      group.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.groups.clear();
    this.drawn.clear();
    for (const part of model.parts) {
      const [x0, y0, z0] = part.bbox.min;
      const [x1, y1, z1] = part.bbox.max;
      const geometry = new THREE.BoxGeometry(Math.max(x1 - x0, 1e-6), Math.max(y1 - y0, 1e-6), Math.max(z1 - z0, 1e-6));
      geometry.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      geometry.computeBoundingBox();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      const group = new THREE.Group();
      group.name = part.id;
      group.userData.partId = part.id;
      group.matrixAutoUpdate = false;
      group.add(mesh);
      this.partsRoot.add(group);
      this.groups.set(part.id, { group, mesh });
      this.drawn.add(part.id);
    }
    this.partsRoot.updateMatrixWorld(true);
  }

  /** Stops following the store. */
  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.abortAll();
  }

  // --- Viewport -----------------------------------------------------------------------------

  get camera(): THREE.Camera {
    return this.projection === 'perspective' ? this.perspective : this.orthographic;
  }

  getPart(partId: string): { group: THREE.Group; mesh: THREE.Mesh } | undefined {
    this.record('getPart', [partId]);
    return this.groups.get(partId);
  }

  getPartBox(partId: string): THREE.Box3 {
    this.record('getPartBox', [partId]);
    return this.boxOf(partId);
  }

  getVisibleBox(): THREE.Box3 {
    this.record('getVisibleBox', []);
    const box = new THREE.Box3();
    for (const id of this.drawn) box.union(this.boxOf(id));
    return box;
  }

  pick(clientX: number, clientY: number): PickResult | null {
    this.record('pick', [clientX, clientY]);
    const s = this.pickScript;
    return typeof s === 'function' ? s(clientX, clientY) : s;
  }

  project(world: THREE.Vector3): { x: number; y: number } {
    this.record('project', [world.clone()]);
    const cam = this.camera;
    cam.updateMatrixWorld();
    const v = world.clone().project(cam);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  setHighlight(source: string, partIds: string[]): void {
    this.record('setHighlight', [source, [...partIds]]);
    if (partIds.length === 0) this.highlights.delete(source);
    else this.highlights.set(source, [...partIds]);
  }

  createLabel(text: string): SceneLabel {
    this.record('createLabel', [text]);
    const object = new THREE.Object3D();
    this.overlay.add(object);
    const label: FakeLabel = {
      position: object.position,
      text,
      visible: true,
      disposed: false,
      setText: (t) => {
        label.text = t;
      },
      setVisible: (v) => {
        label.visible = v;
      },
      dispose: () => {
        label.disposed = true;
        object.removeFromParent();
      },
    };
    this.labels.push(label);
    return label;
  }

  fit(box?: THREE.Box3): void {
    this.record('fit', [box?.clone()]);
    this.lastFit = (box ?? this.getVisibleBox()).clone();
  }

  setView(view: StandardView): void {
    this.record('setView', [view]);
    this.lastView = view;
    const dir = VIEW_DIRECTIONS[view];
    for (const cam of [this.perspective, this.orthographic]) {
      cam.position.copy(dir).multiplyScalar(300);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
    }
  }

  setProjection(p: Projection): void {
    this.record('setProjection', [p]);
    this.projection = p;
  }

  getProjection(): Projection {
    return this.projection;
  }

  mmPerPixel(): number | null {
    if (this.projection !== 'orthographic') return null;
    const o = this.orthographic;
    return (o.top - o.bottom) / o.zoom / this.height;
  }

  setClipping(planes: THREE.Plane[]): void {
    this.record('setClipping', [planes.map((p) => p.clone())]);
    this.clipping = planes.slice();
  }

  setOrbitEnabled(enabled: boolean): void {
    this.record('setOrbitEnabled', [enabled]);
    this.orbitEnabled = enabled;
  }

  animate(durationMs: number, onUpdate: (t: number) => void, opts?: AnimateOptions): Promise<void> {
    this.record('animate', [durationMs]);
    const signal = opts?.signal;
    const info: FakeAnimation = { durationMs, elapsed: 0, values: [], aborted: false, done: false };
    this.animations.push(info);
    if (signal?.aborted) {
      info.aborted = true;
      return Promise.reject(new DOMException('The animation was aborted.', 'AbortError'));
    }
    return new Promise<void>((resolve, reject) => {
      const running = Object.assign(info, { onUpdate, resolve, reject, cleanup: () => {} }) as RunningAnimation;
      if (signal) {
        const onAbort = () => this.abortOne(running);
        signal.addEventListener('abort', onAbort, { once: true });
        running.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      this.running.add(running);
    });
  }

  requestRender(): void {
    this.renderRequests++;
  }

  onBeforeRender(cb: () => void): () => void {
    this.record('onBeforeRender', []);
    const entry = () => cb();
    this.beforeRender.add(entry);
    return () => {
      this.beforeRender.delete(entry);
    };
  }

  // --- Internals ----------------------------------------------------------------------------

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args });
  }

  private boxOf(partId: string): THREE.Box3 {
    const p = this.groups.get(partId);
    const box = new THREE.Box3();
    if (!p) return box;
    p.group.updateMatrixWorld(true);
    return box.copy(p.mesh.geometry.boundingBox!).applyMatrix4(p.mesh.matrixWorld);
  }

  private update(a: RunningAnimation, t: number): void {
    a.values.push(t);
    try {
      a.onUpdate(t);
    } catch (e) {
      this.running.delete(a);
      a.cleanup();
      a.reject(e);
      return;
    }
    if (t >= 1 && this.running.has(a)) {
      this.running.delete(a);
      a.cleanup();
      a.done = true;
      a.resolve();
    }
  }

  private abortOne(a: RunningAnimation): void {
    if (!this.running.has(a)) return;
    this.running.delete(a);
    a.cleanup();
    a.aborted = true;
    a.reject(new DOMException('The animation was aborted.', 'AbortError'));
  }

  private attach(store: StoreApi<CoreState>): void {
    let model: Model | null = null;
    const apply = (s: CoreState) => {
      if (s.model !== model) {
        model = s.model;
        if (model) this.buildParts(model);
        else this.buildParts({ parts: [] } as unknown as Model);
      }
      if (!s.model) return;
      const poses = resolvePoses(s.model, s.effectiveAssembly(), s.view);
      this.drawn.clear();
      for (const [id, { group }] of this.groups) {
        const r = poses.get(id);
        group.matrix.fromArray(r?.matrix ?? new THREE.Matrix4().toArray());
        group.matrixWorldNeedsUpdate = true;
        const drawn = (r?.visible ?? true) && !s.hidden.has(id) && (s.isolated === null || s.isolated === id);
        group.visible = drawn;
        if (drawn) this.drawn.add(id);
      }
      this.partsRoot.updateMatrixWorld(true);
    };
    apply(store.getState());
    this.unsubscribe = store.subscribe((s, prev) => {
      if (s.model !== prev.model || s.status !== prev.status) {
        if (s.status === 'loading' || s.status === 'empty' || s.model !== prev.model) this.abortAll();
      }
      apply(s);
    });
  }
}
