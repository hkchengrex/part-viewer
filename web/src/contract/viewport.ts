// The viewport (contracts section 10), implemented by the viewer core behind `createViewport`.
//
// Rules every feature follows:
// - Call requestRender() after changing anything visible. Use animate() for every timed change.
//   Never start a free-running loop.
// - animate(): calls onUpdate with an eased t from 0 to 1, renders each frame, and resolves after the
//   call with t = 1. Animations are independent and run concurrently. When `signal` aborts, no further
//   onUpdate call is made and the promise rejects with a DOMException named 'AbortError'. Opening,
//   reloading or closing a model aborts every running animation the same way.
// - Add scene helpers only under `overlay` and remove them on dispose. Text in the scene only through
//   createLabel().
// - Pointer ownership: the core handles hover and click selection while the store's `tool` is null.
//   A feature that needs canvas clicks sets `tool`, listens on domElement while it holds it, and
//   releases it with setTool(null). Escape releases the current tool. The section plane is a display
//   mode, not a tool.
// - Orbit, pan and zoom always stay with the core, also while a tool is held. A tool treats a press
//   as a click only when the pointer moved less than 4 px between down and up: use isClick() from
//   ./pointer, so that an orbit drag never picks a point.
// - Dragging something in the scene: setOrbitEnabled(false) during the drag, restored on release.
// - A feature may claim a pointerdown in the capture phase when it lands on one of its own overlay
//   objects, and must stop its propagation so the core does not also select or orbit.
// - Overlay objects are never returned by pick() and never counted in getPartBox()/getVisibleBox().
// - While clipping planes are set, parts are drawn double-sided with darkened back faces and edge
//   lines are clipped too; overlay objects and the grid are not clipped. Clearing restores the
//   normal appearance exactly.

import type * as THREE from 'three';

export type StandardView = 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
export type Projection = 'perspective' | 'orthographic';

export interface PickResult {
  partId: string;
  /** World coordinates of the hit. */
  point: THREE.Vector3;
  /** World-space normal of the hit face. */
  normal: THREE.Vector3;
  /** The hit triangle's corners in world coordinates. */
  face: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

/** A text label in the scene, created with `createLabel`. */
export interface SceneLabel {
  /** World position; change it and call requestRender(). */
  position: THREE.Vector3;
  setText(t: string): void;
  setVisible(v: boolean): void;
  dispose(): void;
}

export interface AnimateOptions {
  signal?: AbortSignal;
}

export interface Viewport {
  /** Receives pointer events. */
  readonly domElement: HTMLElement;
  readonly scene: THREE.Scene;
  /** A getter: the current camera. It is a different object after setProjection; never cache it. */
  readonly camera: THREE.Camera;
  /** Features add helper objects here; never to scene directly. */
  readonly overlay: THREE.Group;
  getPart(partId: string): { group: THREE.Group; mesh: THREE.Mesh } | undefined;
  /** In the current pose. */
  getPartBox(partId: string): THREE.Box3;
  /** Visible parts, current poses. */
  getVisibleBox(): THREE.Box3;
  pick(clientX: number, clientY: number): PickResult | null;
  /** Client coordinates. */
  project(world: THREE.Vector3): { x: number; y: number };
  /** One highlight set per source; an empty list clears that source. */
  setHighlight(source: string, partIds: string[]): void;
  createLabel(text: string): SceneLabel;
  fit(box?: THREE.Box3): void;
  setView(view: StandardView): void;
  setProjection(p: Projection): void;
  getProjection(): Projection;
  /** Orthographic only; null in perspective. */
  mmPerPixel(): number | null;
  setClipping(planes: THREE.Plane[]): void;
  setOrbitEnabled(enabled: boolean): void;
  animate(durationMs: number, onUpdate: (t: number) => void, opts?: AnimateOptions): Promise<void>;
  /** Rendering is on demand; nothing renders while idle. */
  requestRender(): void;
  /** Registers a callback run before each rendered frame; returns its remover. */
  onBeforeRender(cb: () => void): () => void;
}
