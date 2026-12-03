// The viewport (contracts section 10). Rendering is on demand: a frame is drawn only after
// requestRender() or while an animation runs. Camera moves of setView and setProjection are animations
// of their own; a newer camera move, a drag or a model change ends the running one at its end pose.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { StoreApi } from 'zustand';
import { resolvePoses } from '@shared/poses';
import { isClick } from '../contract/pointer';
import type { CoreState } from '../contract/store';
import type { AnimateOptions, PickResult, Projection, SceneLabel, StandardView, Viewport } from '../contract/viewport';
import { Animations } from './animation';
import { clipContentBox } from './clipRange';
import { Cameras, FLAT_FOV_DEG, FOV_DEG, VIEW_DIRECTIONS, framePose, interpolatePose } from './camera';
import type { CameraPose } from './camera';
import { LabelLayer, registerLabelLayout } from './labels';
import { HOVER_SOURCE, PartSet } from './parts';
import type { CoreInternalState } from './state';

const SELECTED_SOURCE = 'core:selected';
const CAMERA_MOVE_MS = 300;
/** Framed when nothing is shown: the default 200 mm grid with room for its labels. */
const DEFAULT_BOX = new THREE.Box3(new THREE.Vector3(-125, -125, 0), new THREE.Vector3(125, 125, 40));
/** Where the camera-following key light sits, in camera space: above, a little left, toward the viewer. */
const KEY_LIGHT_OFFSET = new THREE.Vector3(-0.45, 0.8, 1).normalize();

function cssColor(name: string, fallback: string): string {
  if (typeof getComputedStyle === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

interface CameraAnimation {
  controller: AbortController;
  /** Puts the camera in the move's end state. */
  finish(): void;
}

const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _ndc = new THREE.Vector2();

export class CoreViewport implements Viewport {
  readonly domElement: HTMLDivElement;
  readonly scene = new THREE.Scene();
  readonly overlay = new THREE.Group();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly labels = new LabelLayer();
  private readonly cameras = new Cameras();
  private readonly controls: OrbitControls;
  private readonly parts = new PartSet();
  private readonly animations: Animations;
  private readonly beforeRender = new Set<() => void>();
  private readonly hemisphere = new THREE.HemisphereLight(0xffffff, 0x9aa1ab, 1.7);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1.9);
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribe: () => void;
  private cameraAnim: CameraAnimation | null = null;
  private frameHandle: number | null = null;
  private orbitEnabled = true;
  private width = 1;
  private height = 1;
  private pointerDown: { clientX: number; clientY: number; pointerId: number } | null = null;
  private hoverHandle: number | null = null;
  private hoverPoint: { x: number; y: number } | null = null;
  private disposed = false;

  constructor(
    container: HTMLElement,
    private readonly store: StoreApi<CoreState>,
  ) {
    this.domElement = document.createElement('div');
    this.domElement.className = 'pv-viewport';
    Object.assign(this.domElement.style, { position: 'absolute', inset: '0', overflow: 'hidden', touchAction: 'none' });
    container.appendChild(this.domElement);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%' });
    this.domElement.appendChild(canvas);
    this.domElement.appendChild(this.labels.domElement);
    this.labels.cameraSource = () => this.cameras.current;
    registerLabelLayout(this, this.labels.layout);

    this.scene.background = new THREE.Color(cssColor('--pv-color-viewport', '#eceef1'));
    this.overlay.name = 'overlay';
    this.hemisphere.position.set(0, 0, 1);
    this.scene.add(this.hemisphere, this.sun, this.sun.target, this.parts.root, this.overlay);

    this.animations = new Animations(() => this.requestRender());

    this.controls = new OrbitControls(this.cameras.current, canvas);
    this.controls.enableDamping = false;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('start', this.onControlsStart);
    this.controls.addEventListener('change', this.onControlsChange);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.domElement);
    this.resize();
    this.cameras.apply(framePose(DEFAULT_BOX, VIEW_DIRECTIONS.iso, this.cameras.aspect, this.cameras.projection));
    this.syncControls();

    this.unsubscribe = store.subscribe((s, prev) => this.onStore(s as CoreInternalState, prev as CoreInternalState));
    this.onStore(store.getState() as CoreInternalState, null);
    this.requestRender();
  }

  // --- Store ----------------------------------------------------------------------------------

  private onStore(s: CoreInternalState, prev: CoreInternalState | null): void {
    if (prev && s.loadSeq !== prev.loadSeq) {
      this.stopCameraAnimation();
      this.animations.abortAll();
    }
    const rebuilt = !prev || s.model !== prev.model || s.geometry !== prev.geometry;
    if (rebuilt) {
      if (s.model && s.geometry) this.parts.build(s.model, s.geometry);
      else this.parts.clear();
    }
    const assemblyChanged = rebuilt || s.assemblyOverride !== prev.assemblyOverride;
    if (assemblyChanged) this.parts.applyReferences(new Set(s.effectiveAssembly()?.reference_parts ?? []));
    if (assemblyChanged || s.view !== prev.view || s.hidden !== prev.hidden || s.isolated !== prev.isolated) {
      if (s.model) this.parts.applyPoses(resolvePoses(s.model, s.effectiveAssembly(), s.view), s.hidden, s.isolated);
    }
    if (prev && !s.model && (s.status === 'empty' || s.status === 'error') && (rebuilt || s.status !== prev.status)) {
      // Back to the empty model space: frame the default space, not the model that was closed.
      this.stopCameraAnimation();
      this.cameras.apply(framePose(DEFAULT_BOX, VIEW_DIRECTIONS.iso, this.cameras.aspect, this.cameras.projection));
      this.syncControls();
    }
    if (rebuilt && s.model && s.geometry) {
      this.stopCameraAnimation();
      this.cameras.apply(framePose(this.boxOrDefault(this.getVisibleBox()), VIEW_DIRECTIONS.iso, this.cameras.aspect, this.cameras.projection));
      this.syncControls();
    }
    if (rebuilt || s.hovered !== prev.hovered) this.parts.setHighlight(HOVER_SOURCE, s.hovered ? [s.hovered] : []);
    if (rebuilt || s.selected !== prev.selected) this.parts.setHighlight(SELECTED_SOURCE, s.selected ? [s.selected] : []);
    this.requestRender();
  }

  // --- Pointer: hover and click selection only while no tool is held; orbit always -------------

  private get toolFree(): boolean {
    return this.store.getState().tool === null;
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.pointerDown = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId };
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    const down = this.pointerDown;
    this.pointerDown = null;
    if (!down || e.button !== 0 || !isClick(down, e)) return;
    if (!this.toolFree || !this.store.getState().model) return;
    const hit = this.pick(e.clientX, e.clientY);
    this.store.getState().setSelected(hit ? hit.partId : null);
  };

  private readonly onPointerCancel = () => {
    this.pointerDown = null;
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    if (e.buttons !== 0) return;
    this.hoverPoint = { x: e.clientX, y: e.clientY };
    if (this.hoverHandle !== null) return;
    // At most one pick per frame, however fast the pointer moves.
    this.hoverHandle = requestAnimationFrame(() => {
      this.hoverHandle = null;
      const p = this.hoverPoint;
      if (!p || !this.toolFree || !this.store.getState().model) return;
      const hit = this.pick(p.x, p.y);
      this.store.getState().setHovered(hit ? hit.partId : null);
    });
  };

  private readonly onPointerLeave = () => {
    this.hoverPoint = null;
    if (this.toolFree && this.store.getState().hovered !== null) this.store.getState().setHovered(null);
  };

  private readonly onControlsStart = () => {
    // The user takes the camera: a running camera move ends where it was going.
    this.stopCameraAnimation();
  };

  private readonly onControlsChange = () => {
    this.cameras.target.copy(this.controls.target);
    this.requestRender();
  };

  // --- Viewport members -----------------------------------------------------------------------

  get camera(): THREE.Camera {
    return this.cameras.current;
  }

  getPart(partId: string): { group: THREE.Group; mesh: THREE.Mesh } | undefined {
    const p = this.parts.get(partId);
    return p ? { group: p.group, mesh: p.mesh } : undefined;
  }

  getPartBox(partId: string): THREE.Box3 {
    const p = this.parts.get(partId);
    const box = new THREE.Box3();
    if (!p) return box;
    p.group.updateMatrixWorld(true);
    return p.posedBox.get(p.mesh.matrixWorld, box);
  }

  getVisibleBox(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const p of this.parts.list) if (p.drawn) box.union(this.getPartBox(p.id));
    return box;
  }

  pick(clientX: number, clientY: number): PickResult | null {
    if (this.parts.list.length === 0) return null;
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const camera = this.cameras.current;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(_ndc, camera);
    this.parts.root.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    for (const p of this.parts.list) if (p.drawn) meshes.push(p.mesh);
    const planes = this.parts.clippingPlanes;
    // Without clipping the nearest hit of each mesh is enough; with clipping a hit in the removed part
    // is skipped, so every hit is needed.
    (this.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = planes.length === 0;
    const hits = this.raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      if (!hit.face) continue;
      if (planes.some((pl) => pl.distanceToPoint(hit.point) < 0)) continue;
      const mesh = hit.object as THREE.Mesh;
      const pos = mesh.geometry.getAttribute('position');
      const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [corner(hit.face.a), corner(hit.face.b), corner(hit.face.c)];
      const normal = new THREE.Vector3().subVectors(face[1], face[0]).cross(new THREE.Vector3().subVectors(face[2], face[0])).normalize();
      const partId = mesh.parent?.userData.partId as string;
      return { partId, point: hit.point.clone(), normal, face };
    }
    return null;
  }

  project(world: THREE.Vector3): { x: number; y: number } {
    const camera = this.cameras.current;
    camera.updateMatrixWorld();
    const v = world.clone().project(camera);
    const rect = this.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  setHighlight(source: string, partIds: string[]): void {
    this.parts.setHighlight(source, partIds);
    this.requestRender();
  }

  createLabel(text: string): SceneLabel {
    return this.labels.create(this.overlay, text, () => this.requestRender());
  }

  fit(box?: THREE.Box3): void {
    this.stopCameraAnimation();
    this.cameras.target.copy(this.controls.target);
    const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(this.cameras.current.quaternion);
    this.cameras.apply(framePose(this.boxOrDefault(box ?? this.getVisibleBox()), direction, this.cameras.aspect, this.cameras.projection));
    this.syncControls();
    this.requestRender();
  }

  setView(view: StandardView): void {
    const dir = VIEW_DIRECTIONS[view];
    if (!dir) return;
    this.stopCameraAnimation();
    this.cameras.target.copy(this.controls.target);
    const from = this.cameras.getPose();
    const to = framePose(this.boxOrDefault(this.getVisibleBox()), dir, this.cameras.aspect, this.cameras.projection);
    this.runCameraAnimation(
      (t) => this.applyPose(interpolatePose(from, to, t)),
      () => {
        this.applyPose(to);
        this.syncControls();
      },
    );
  }

  setProjection(p: Projection): void {
    if (p !== 'perspective' && p !== 'orthographic') return;
    if (p === this.cameras.projection) return;
    this.stopCameraAnimation();
    this.cameras.target.copy(this.controls.target);
    const pose = this.cameras.getPose();
    this.cameras.projection = p;
    // A dolly zoom on the perspective camera: the view flattens toward (or opens up from) the
    // orthographic view while the size at the target stays the same.
    const fovAt = (from: number, to: number, t: number) => {
      const a = Math.log(Math.tan(THREE.MathUtils.degToRad(from / 2)));
      const b = Math.log(Math.tan(THREE.MathUtils.degToRad(to / 2)));
      return THREE.MathUtils.radToDeg(2 * Math.atan(Math.exp(THREE.MathUtils.lerp(a, b, t))));
    };
    if (p === 'orthographic') {
      // The orthographic camera is set up at once, so mmPerPixel() answers for the end state.
      this.cameras.applyOrthographic(pose);
      this.runCameraAnimation(
        (t) => this.cameras.applyPerspective(pose, fovAt(FOV_DEG, FLAT_FOV_DEG, t)),
        () => {
          this.cameras.applyPerspective(pose, FOV_DEG);
          this.cameras.drawing = 'orthographic';
          this.cameras.applyOrthographic(pose);
          this.syncControls();
        },
      );
    } else {
      this.cameras.drawing = 'perspective';
      this.cameras.applyPerspective(pose, FLAT_FOV_DEG);
      this.controls.object = this.cameras.perspective;
      this.runCameraAnimation(
        (t) => this.cameras.applyPerspective(pose, fovAt(FLAT_FOV_DEG, FOV_DEG, t)),
        () => {
          this.cameras.applyPerspective(pose, FOV_DEG);
          this.syncControls();
        },
      );
    }
  }

  getProjection(): Projection {
    return this.cameras.projection;
  }

  mmPerPixel(): number | null {
    return this.cameras.mmPerPixel(this.height);
  }

  setClipping(planes: THREE.Plane[]): void {
    this.parts.setClipping(planes);
    this.requestRender();
  }

  setOrbitEnabled(enabled: boolean): void {
    this.orbitEnabled = enabled;
    this.controls.enabled = enabled;
  }

  animate(durationMs: number, onUpdate: (t: number) => void, opts?: AnimateOptions): Promise<void> {
    return this.animations.start(durationMs, onUpdate, opts?.signal);
  }

  requestRender(): void {
    if (this.frameHandle !== null || this.disposed) return;
    this.frameHandle = requestAnimationFrame(this.frame);
  }

  onBeforeRender(cb: () => void): () => void {
    const entry = () => cb();
    this.beforeRender.add(entry);
    return () => {
      this.beforeRender.delete(entry);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameHandle !== null) cancelAnimationFrame(this.frameHandle);
    if (this.hoverHandle !== null) cancelAnimationFrame(this.hoverHandle);
    this.cameraAnim = null;
    this.animations.abortAll();
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.controls.removeEventListener('start', this.onControlsStart);
    this.controls.removeEventListener('change', this.onControlsChange);
    this.controls.dispose();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerCancel);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.parts.dispose();
    this.labels.dispose();
    this.hemisphere.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.domElement.remove();
  }

  // --- Camera moves ---------------------------------------------------------------------------

  private applyPose(pose: CameraPose): void {
    this.cameras.apply(pose);
    this.controls.target.copy(pose.target);
  }

  private runCameraAnimation(update: (t: number) => void, finish: () => void): void {
    const controller = new AbortController();
    const anim: CameraAnimation = { controller, finish };
    this.cameraAnim = anim;
    const settle = () => {
      if (this.cameraAnim !== anim) return;
      this.cameraAnim = null;
      finish();
      this.requestRender();
    };
    this.animations.start(CAMERA_MOVE_MS, update, controller.signal).then(settle, settle);
  }

  /** Ends the running camera move at its end state, synchronously. */
  private stopCameraAnimation(): void {
    const anim = this.cameraAnim;
    if (!anim) return;
    this.cameraAnim = null;
    anim.controller.abort();
    anim.finish();
    this.requestRender();
  }

  /** Points the orbit controls at the drawing camera and the target. */
  private syncControls(): void {
    this.controls.object = this.cameras.current;
    this.controls.target.copy(this.cameras.target);
    this.controls.update();
    this.cameras.target.copy(this.controls.target);
  }

  // --- Internals ------------------------------------------------------------------------------

  private boxOrDefault(box: THREE.Box3): THREE.Box3 {
    return box.isEmpty() ? DEFAULT_BOX.clone() : box;
  }

  private resize(): void {
    const w = Math.max(1, this.domElement.clientWidth);
    const h = Math.max(1, this.domElement.clientHeight);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.labels.setSize(w, h);
    this.cameras.setAspect(w / h);
    // Draw at once: resizing clears the canvas.
    this.renderNow();
  }

  private readonly frame = (now: number) => {
    this.frameHandle = null;
    this.animations.step(now);
    this.renderNow();
    if (this.animations.active) this.requestRender();
  };

  /** The sphere the near and far planes are fitted to (see clipRange.ts). */
  private contentSphere(): THREE.Sphere {
    return clipContentBox(this.parts.root, this.overlay, this.cameras.target, DEFAULT_BOX, _box).getBoundingSphere(_sphere);
  }

  private renderNow(): void {
    if (this.disposed) return;
    for (const cb of [...this.beforeRender]) {
      try {
        cb();
      } catch (e) {
        console.error(e);
      }
    }
    if (!this.cameraAnim) this.cameras.target.copy(this.controls.target);
    const camera = this.cameras.current;
    this.scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    this.cameras.updateClipRange(this.contentSphere());
    this.sun.position.copy(KEY_LIGHT_OFFSET).applyQuaternion(camera.quaternion).multiplyScalar(1000).add(this.cameras.target);
    this.sun.target.position.copy(this.cameras.target);
    this.sun.target.updateMatrixWorld();
    this.renderer.render(this.scene, camera);
    // Labels that moved, appeared or went away: one more frame, so features that place their labels
    // around other labels (LabelLayout) see where these were drawn.
    if (this.labels.render(this.scene, camera)) this.requestRender();
  }
}
