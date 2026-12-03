// Turning a pose on screen into draft edits, shared by the gizmo and the numeric fields.
// Placements: the pose on screen is the placement (the view is forced to assembled, explode 0, no step).
// States: the state pose S is chosen so that S * placement equals the pose on screen.

import type { StoreApi } from 'zustand';
import { identity, multiply, fromTranslation } from '@shared/math';
import { resolvePoses } from '@shared/poses';
import type { Mat4, Vec3 } from '@shared/types';
import type { CoreState } from '../../contract/store';
import { reduceDraft } from './draft';
import type { DraftAction } from './draft';
import { bboxCenter, serializePose, specMatrix, statePoseFor } from './pose';
import { dispatch, forceView, preview, viewIsForced } from './session';
import { authoringStore } from './store';

type Core = StoreApi<CoreState>;

/** The part's pose on screen: what the core draws for the current view and effective assembly. */
export function screenPose(core: Core, part: string): Mat4 | null {
  const c = core.getState();
  if (!c.model || !c.model.parts.some((p) => p.id === part)) return null;
  return resolvePoses(c.model, c.effectiveAssembly(), c.view).get(part)?.matrix ?? identity();
}

/** The gizmo's pivot for a part: the centre of its stored bounding box. */
export function pivotOf(core: Core, part: string): Vec3 {
  const p = core.getState().model?.parts.find((q) => q.id === part);
  return p ? bboxCenter(p.bbox) : [0, 0, 0];
}

/** The pivot's world matrix: pose * T(pivot). */
export function pivotMatrix(pose: Mat4, pivot: Vec3): Mat4 {
  return multiply(pose, fromTranslation(pivot));
}

/** The pose whose pivot frame is `pivotWorld`: pivotWorld * T(-pivot). */
export function poseFromPivot(pivotWorld: Mat4, pivot: Vec3): Mat4 {
  return multiply(pivotWorld, fromTranslation([-pivot[0], -pivot[1], -pivot[2]]));
}

/** The draft edit that puts `part` at `target` on screen in the current editor, or null when none applies. */
export function editFor(part: string, target: Mat4): DraftAction | null {
  const s = authoringStore.getState();
  const draft = s.history.present;
  if (s.target === 'placements') return { type: 'setPlacement', part, pose: serializePose(target) };
  if (s.target === 'states' && s.stateId) {
    const placement = specMatrix(draft.placements?.[part]);
    return { type: 'setStatePose', id: s.stateId, part, pose: serializePose(statePoseFor(target, placement)) };
  }
  return null;
}

/** Makes sure the view is the forced one before an edit, so that the pose on screen is the one edited. */
export function prepareEdit(core: Core): void {
  if (!viewIsForced(core)) forceView(core);
}

/** Records an edit that puts `part` at `target` on screen (one undo entry). */
export function commitScreenPose(core: Core, part: string, target: Mat4): void {
  const action = editFor(part, target);
  if (action) dispatch(core, action);
}

/** Shows `part` at `target` without recording it (during a drag). */
export function previewScreenPose(core: Core, part: string, target: Mat4): void {
  const action = editFor(part, target);
  if (action) preview(core, reduceDraft(authoringStore.getState().history.present, action));
}
