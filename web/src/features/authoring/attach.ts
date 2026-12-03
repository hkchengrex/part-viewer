// Viewport work of the authoring feature, run from init: the transform gizmo on a proxy under the
// overlay, picking while the tool is held, following the core store, and the unsaved-changes guard.

import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { DEG } from '@shared/math';
import type { FeatureInitContext } from '../../contract/feature';
import { registerLeaveGuard } from '../../contract/leave';
import { isClick } from '../../contract/pointer';
import type { CoreState } from '../../contract/store';
import { commitScreenPose, pivotMatrix, pivotOf, poseFromPivot, prepareEdit, previewScreenPose, screenPose } from './edit';
import { roundToIncrement } from './pose';
import { adoptExternal, exit, forceView, isDirty, leaveGuard, preview, restartSession, syncTool, viewIsForced, wantsTool } from './session';
import { authoringStore } from './store';

/** Name of the gizmo's root under the overlay (tests look for it). */
export const GIZMO_NAME = 'authoring-gizmo';

const local = () => authoringStore.getState();

/** Anything larger than this (mm, in the object's own frame) is a drag helper, not a handle. */
const HUGE = 1000;

/**
 * The core sets its near and far planes from the bounding box of the parts and the overlay, hidden
 * objects included. TransformControls carries an invisible 100 m drag plane and axis lines scaled to
 * 1 km, which pushed the near plane past the model and blanked the view. Give those objects an empty
 * bounding box so the bounds ignore them. Mesh raycasting also tests the bounding box, so their
 * raycast puts the real box back for the duration of the test (the drag plane must still be hit).
 */
export function keepOutOfBounds(root: THREE.Object3D): void {
  const size = new THREE.Vector3();
  const realBoxes = new Map<THREE.BufferGeometry, THREE.Box3>(); // geometry can be shared between objects
  root.traverse((obj) => {
    const geometry = (obj as THREE.Object3D & { geometry?: THREE.BufferGeometry }).geometry;
    if (!geometry) return;
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    const real = realBoxes.get(geometry) ?? geometry.boundingBox!;
    real.getSize(size).multiply(obj.scale);
    if (Math.max(Math.abs(size.x), Math.abs(size.y), Math.abs(size.z)) <= HUGE) return;
    realBoxes.set(geometry, real);
    const empty = new THREE.Box3();
    geometry.boundingBox = empty;
    const raycast = obj.raycast.bind(obj);
    obj.raycast = (raycaster, hits) => {
      geometry.boundingBox = real;
      try {
        raycast(raycaster, hits);
      } finally {
        geometry.boundingBox = empty;
      }
    };
  });
}

export function attachAuthoring({ viewport, store: core }: FeatureInitContext): () => void {
  const proxy = new THREE.Object3D();
  proxy.name = 'authoring-gizmo-proxy';
  const controls = new TransformControls(viewport.camera);
  controls.setSpace('world');
  controls.setSize(1);
  const helper = controls.getHelper();
  helper.name = GIZMO_NAME;
  keepOutOfBounds(helper);

  let part: string | null = null;
  let shown = false;
  let dragging: { pointerId: number; part: string; start: THREE.Vector3 } | null = null;
  let down: PointerEvent | null = null;

  // TransformControls' pointer methods read only x, y (normalised device coordinates) and button; its
  // type declarations ask for a PointerEvent.
  const pointerNdc = (e: { clientX: number; clientY: number; button: number }, button = e.button): PointerEvent => {
    const r = viewport.domElement.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button } as unknown as PointerEvent;
  };

  /** Places the proxy on the part's pivot, in the pose on screen. */
  const placeProxy = () => {
    if (!part) return;
    const pose = screenPose(core, part);
    if (!pose) return;
    new THREE.Matrix4().fromArray(pivotMatrix(pose, pivotOf(core, part))).decompose(proxy.position, proxy.quaternion, proxy.scale);
    proxy.updateMatrixWorld(true);
  };

  const show = (next: string) => {
    if (!shown) {
      viewport.overlay.add(proxy);
      viewport.overlay.add(helper);
      shown = true;
    }
    if (part !== next || controls.object !== proxy) {
      part = next;
      controls.attach(proxy);
    }
  };

  const hide = () => {
    if (!shown) return;
    endDrag(false);
    controls.detach();
    proxy.removeFromParent();
    helper.removeFromParent();
    shown = false;
    part = null;
  };

  /** Brings the gizmo in line with both stores. */
  const refresh = () => {
    const c = core.getState();
    const a = local();
    const target = c.selected;
    const visible =
      a.editing && wantsTool() && !a.lostTool && c.tool === 'authoring' && c.status === 'ready' && target !== null && c.model?.parts.some((p) => p.id === target) === true;
    if (!visible) hide();
    else {
      show(target!);
      controls.setMode(a.gizmoMode);
      controls.setRotationSnap(a.rotateIncrement > 0 ? a.rotateIncrement * DEG : null);
      // Translation increments are applied to the offset from the drag start (see onObjectChange), not
      // to absolute coordinates as TransformControls would.
      controls.setTranslationSnap(null);
      if (!dragging) placeProxy();
    }
    viewport.requestRender();
  };

  // --- Dragging and picking (only while the tool is ours) -------------------------------------

  const onObjectChange = () => {
    if (!dragging) return;
    const inc = local().translateIncrement;
    if (local().gizmoMode === 'translate' && inc > 0) {
      const d = proxy.position.clone().sub(dragging.start);
      proxy.position.set(
        dragging.start.x + roundToIncrement(d.x, inc),
        dragging.start.y + roundToIncrement(d.y, inc),
        dragging.start.z + roundToIncrement(d.z, inc),
      );
    }
    proxy.updateMatrixWorld(true);
    previewScreenPose(core, dragging.part, poseFromPivot(proxy.matrixWorld.toArray(), pivotOf(core, dragging.part)));
  };
  controls.addEventListener('objectChange', onObjectChange);
  const onControlsChange = () => viewport.requestRender();
  controls.addEventListener('change', onControlsChange);

  const onWindowMove = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== dragging.pointerId) return;
    controls.camera = viewport.camera;
    controls.pointerMove(pointerNdc(e, -1));
  };

  const onWindowUp = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== dragging.pointerId) return;
    controls.pointerUp(pointerNdc(e));
    endDrag(true);
  };

  /** Ends a drag; `commit` records the result as one undo entry. */
  function endDrag(commit: boolean) {
    if (!dragging) return;
    const d = dragging;
    dragging = null;
    window.removeEventListener('pointermove', onWindowMove, true);
    window.removeEventListener('pointerup', onWindowUp, true);
    window.removeEventListener('pointercancel', onWindowUp, true);
    viewport.setOrbitEnabled(true);
    if (controls.dragging) controls.pointerUp(null);
    if (commit) {
      proxy.updateMatrixWorld(true);
      commitScreenPose(core, d.part, poseFromPivot(proxy.matrixWorld.toArray(), pivotOf(core, d.part)));
    }
    // A drag that changed nothing (or was cancelled) leaves no entry: show the draft again.
    const present = local().history.present;
    if (local().editing && local().pushed !== present) preview(core, present);
    refresh();
  }

  /** Capture phase: a press on a gizmo handle is ours, so the core neither orbits nor selects. */
  const onPointerDownCapture = (e: PointerEvent) => {
    if (e.button !== 0) return;
    down = core.getState().tool === 'authoring' ? e : null;
    if (!shown || !part || dragging) return;
    controls.camera = viewport.camera;
    const ndc = pointerNdc(e);
    controls.pointerHover(ndc);
    if (controls.axis === null) return;
    e.stopImmediatePropagation();
    e.stopPropagation();
    e.preventDefault();
    down = null;
    if (!local().editing) return;
    if (!viewIsForced(core)) {
      // The view moved since the gizmo was placed (for example the step player): put it back first,
      // so that the drag edits the pose that is on screen.
      prepareEdit(core);
      placeProxy();
      controls.pointerHover(ndc);
      if (controls.axis === null) return;
    }
    dragging = { pointerId: e.pointerId, part, start: proxy.position.clone() };
    viewport.setOrbitEnabled(false);
    window.addEventListener('pointermove', onWindowMove, true);
    window.addEventListener('pointerup', onWindowUp, true);
    window.addEventListener('pointercancel', onWindowUp, true);
    controls.pointerDown(ndc);
    viewport.requestRender();
  };

  /** Hovering a handle highlights it. */
  const onPointerMove = (e: PointerEvent) => {
    if (!shown || dragging || e.buttons !== 0) return;
    controls.camera = viewport.camera;
    const before = controls.axis;
    controls.pointerHover(pointerNdc(e));
    if (controls.axis !== before) viewport.requestRender();
  };

  /** While we hold the tool, a real click (not an orbit drag) chooses the part being edited. */
  const onPointerUp = (e: PointerEvent) => {
    const start = down;
    down = null;
    if (!start || dragging || e.button !== 0 || !isClick(start, e)) return;
    const c = core.getState();
    if (c.tool !== 'authoring' || !local().editing) return;
    const hit = viewport.pick(e.clientX, e.clientY);
    c.setSelected(hit ? hit.partId : null);
  };

  const el = viewport.domElement;
  el.addEventListener('pointerdown', onPointerDownCapture, true);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);

  const removeBeforeRender = viewport.onBeforeRender(() => {
    // The camera is a different object after setProjection; never cache it.
    controls.camera = viewport.camera;
  });

  // --- Following the core store ----------------------------------------------------------------

  // The model last seen with status 'ready'. A different object means a new load (also a reload of
  // the same model, which resets the override, the view and the tool).
  let readyModel = core.getState().status === 'ready' ? core.getState().model : null;

  const onCore = (s: CoreState, prev: CoreState) => {
    let newLoad = false;
    if (s.status === 'ready' && s.model !== readyModel) {
      readyModel = s.model;
      newLoad = true;
    }
    const a = local();
    if (a.editing && !a.awaitingReload) {
      if (s.status === 'empty' || s.status === 'error' || (s.status === 'ready' && s.model?.id !== a.modelId)) {
        exit(core);
        refresh();
        return;
      }
      if (newLoad) {
        // The same model was reloaded by someone else (for example an assembly file was applied and
        // saved): the reload reset the override, view and tool. Without unsaved changes, start again
        // from the assembly that applies now; with them (the leave guard already asked), keep the draft.
        if (isDirty()) {
          preview(core, a.history.present);
          forceView(core);
          syncTool(core);
        } else {
          restartSession(core);
        }
      } else if (s.status === 'ready' && s.assemblyOverride !== prev.assemblyOverride && s.assemblyOverride !== local().pushed) {
        adoptExternal(core, s.assemblyOverride);
      }
      if (prev.tool === 'authoring' && core.getState().tool !== 'authoring' && wantsTool() && !local().lostTool) {
        authoringStore.setState({ lostTool: true });
      }
    }
    if (s.selected !== prev.selected || s.tool !== prev.tool || s.view !== prev.view || s.assemblyOverride !== prev.assemblyOverride || s.model !== prev.model || s.status !== prev.status) {
      refresh();
    }
  };
  const unsubscribeCore = core.subscribe(onCore);
  const unsubscribeLocal = authoringStore.subscribe((a, prev) => {
    if (
      a.editing !== prev.editing ||
      a.history !== prev.history ||
      a.target !== prev.target ||
      a.stateId !== prev.stateId ||
      a.gizmoMode !== prev.gizmoMode ||
      a.rotateIncrement !== prev.rotateIncrement ||
      a.lostTool !== prev.lostTool
    ) {
      refresh();
    }
  });

  // --- Unsaved changes: navigating away asks first --------------------------------------------

  // The app shell follows hash changes, and a hashchange event cannot be stopped before it does. The
  // Navigation API's navigate event comes first and can cancel the change, so the route (and the open
  // model) stays until the user has confirmed. Browsers without it are guarded only on unload.
  const navigation = (window as { navigation?: Navigation }).navigation;
  const onNavigate = (e: NavigateEvent) => {
    if (!e.hashChange || !e.cancelable || !isDirty()) return;
    e.preventDefault();
    // With another authoring question open (reset, or a leave guard waiting for its answer), that
    // question stays and is not answered by this; the user answers it and can navigate again.
    if (local().confirm === null) authoringStore.setState({ confirm: { kind: 'navigate', hash: new URL(e.destination.url).hash || '#/' } });
  };
  navigation?.addEventListener('navigate', onNavigate);

  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!isDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onBeforeUnload);

  // Other features ask before they close or replace the model (confirmLeave).
  const removeLeaveGuard = registerLeaveGuard(leaveGuard);

  refresh();

  return () => {
    removeLeaveGuard();
    unsubscribeCore();
    unsubscribeLocal();
    navigation?.removeEventListener('navigate', onNavigate);
    window.removeEventListener('beforeunload', onBeforeUnload);
    el.removeEventListener('pointerdown', onPointerDownCapture, true);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', onPointerUp);
    removeBeforeRender();
    hide();
    controls.removeEventListener('objectChange', onObjectChange);
    controls.removeEventListener('change', onControlsChange);
    // Not controls.dispose(): it disconnects from a DOM element the controls were never connected to
    // (we feed them pointer events ourselves). The helper owns the gizmo's geometry and materials.
    helper.dispose();
    if (local().editing) exit(core);
  };
}
