// The edit session: entering and leaving edit mode, edits with undo and redo, save, revert, reset
// and download. Functions take the core store as an argument (from useCoreStore or the init ctx), so
// this module never holds a reference to it.

import type { StoreApi } from 'zustand';
import { slugify } from '@shared/identity';
import { validateAssembly } from '@shared/validateAssembly';
import { ASSEMBLED_STATE } from '@shared/types';
import type { Assembly, Model } from '@shared/types';
import { api as defaultApi } from '../../contract/api';
import type { ApiClient } from '../../contract/api';
import type { CoreState } from '../../contract/store';
import { applyEdit, cleanAssembly, cloneAssembly, createHistory, redo as redoHistory, sameAssembly, undo as undoHistory } from './draft';
import type { DraftAction } from './draft';
import { authoringStore } from './store';
import type { EditTarget } from './store';

type Core = StoreApi<CoreState>;

const local = () => authoringStore.getState();
const setLocal = authoringStore.setState;

export function isDirty(): boolean {
  const s = local();
  return s.editing && !sameAssembly(s.history.present, s.baseline);
}

/** True while the gizmo needs canvas clicks: placements, or a selected state. */
export function wantsTool(): boolean {
  const s = local();
  return s.editing && (s.target === 'placements' || (s.target === 'states' && s.stateId !== null));
}

function push(core: Core, a: Assembly): void {
  setLocal({ pushed: a });
  core.getState().setAssemblyOverride(a);
}

/** Takes or releases the tool to match what the current editor needs. */
export function syncTool(core: Core): void {
  const c = core.getState();
  if (wantsTool()) {
    if (!local().lostTool && c.tool !== 'authoring') c.setTool('authoring');
  } else {
    if (local().lostTool) setLocal({ lostTool: false });
    if (c.tool === 'authoring') c.setTool(null);
  }
}

/** Puts the view where the current editor needs it, so the pose on screen is the one being edited. */
export function forceView(core: Core): void {
  const s = local();
  const c = core.getState();
  if (s.target === 'placements') c.setViewState({ stateId: ASSEMBLED_STATE, explode: 0, step: null, stateBlend: undefined });
  else if (s.target === 'states' && s.stateId) c.setViewState({ stateId: s.stateId, explode: 0, step: null, stateBlend: undefined });
}

/** True when the view is the one forceView sets for the current editor. */
export function viewIsForced(core: Core): boolean {
  const s = local();
  const v = core.getState().view;
  const plain = v.explode === 0 && v.step === null && (!v.stateBlend || v.stateBlend.t >= 1);
  if (s.target === 'placements') return plain && v.stateId === ASSEMBLED_STATE;
  if (s.target === 'states' && s.stateId) return plain && v.stateId === s.stateId;
  return true;
}

/** Closes the open confirmation; a pending leave guard gets `leave` as its answer. */
function settleConfirm(leave: boolean): void {
  const c = local().confirm;
  if (c === null) return;
  setLocal({ confirm: null });
  if (c.kind === 'guard') c.resolve(leave);
}

function startSession(core: Core, keepTarget: boolean): void {
  settleConfirm(true);
  const c = core.getState();
  const loaded = cloneAssembly(c.effectiveAssembly());
  const prev = local();
  setLocal({
    editing: true,
    modelId: c.model?.id ?? null,
    history: createHistory(loaded),
    baseline: cloneAssembly(loaded),
    awaitingReload: false,
    target: keepTarget ? prev.target : 'parts',
    stateId: keepTarget && loaded.states?.some((st) => st.id === prev.stateId) ? prev.stateId : null,
    stepIndex: keepTarget && prev.stepIndex !== null && prev.stepIndex < (loaded.steps?.length ?? 0) ? prev.stepIndex : null,
    lostTool: false,
    confirm: null,
    busy: false,
    stepMessage: null,
  });
  push(core, local().history.present);
  forceView(core);
  syncTool(core);
}

/**
 * Starts the session again from the assembly that applies now, keeping the editor that is open. For a
 * reload of the same model by someone else while there are no unsaved changes.
 */
export function restartSession(core: Core): void {
  if (!local().editing) return;
  setLocal({ overrideAtEntry: core.getState().assemblyOverride });
  startSession(core, true);
}

export function enter(core: Core): void {
  const c = core.getState();
  if (local().editing || c.status !== 'ready' || !c.model) return;
  setLocal({ overrideAtEntry: c.assemblyOverride, message: null });
  startSession(core, false);
}

/** Leaves edit mode. Unsaved changes are dropped; the override the model had before is put back. */
export function exit(core: Core): void {
  const s = local();
  if (!s.editing) return;
  const restore = s.overrideAtEntry;
  // Ending the session answers a waiting leave guard: nothing is left to lose.
  settleConfirm(true);
  setLocal({ editing: false, lostTool: false, busy: false, awaitingReload: false, message: null, stepMessage: null, pushed: null });
  const c = core.getState();
  if (c.tool === 'authoring') c.setTool(null);
  if (c.model && c.model.id === s.modelId) c.setAssemblyOverride(restore);
}

/** Leaving asks first when there are unsaved changes. */
export function requestLeave(core: Core): void {
  if (isDirty()) setLocal({ confirm: { kind: 'leave' } });
  else exit(core);
}

/**
 * The leave guard (web/src/contract/leave.ts): `true` at once without unsaved changes; otherwise asks
 * with the discard dialog. Discarding ends the session, so the same leave is not asked about again
 * (also not by the navigate handler when the caller then changes the hash).
 */
export function leaveGuard(): Promise<boolean> {
  if (!isDirty()) return Promise.resolve(true);
  // A guard question replaces a pending leave or navigate question.
  settleConfirm(false);
  return new Promise<boolean>((resolve) => setLocal({ confirm: { kind: 'guard', resolve } }));
}

/** The answer to the discard dialog: discard ends the session (and goes where the user was going); stay keeps the draft. */
export function answerDiscard(core: Core, discard: boolean): void {
  const c = local().confirm;
  if (!c || c.kind === 'reset') return;
  if (!discard) {
    settleConfirm(false);
    return;
  }
  exit(core);
  if (c.kind === 'navigate') window.location.hash = c.hash;
}

export function dispatch(core: Core, action: DraftAction): void {
  const s = local();
  if (!s.editing) return;
  const history = applyEdit(s.history, action);
  if (history === s.history) return;
  setLocal({ history });
  afterHistoryChange(core);
}

function afterHistoryChange(core: Core): void {
  const s = local();
  const present = s.history.present;
  const patch: Partial<ReturnType<typeof local>> = {};
  if (s.stateId !== null && !present.states?.some((st) => st.id === s.stateId)) patch.stateId = null;
  if (s.stepIndex !== null && s.stepIndex >= (present.steps?.length ?? 0)) patch.stepIndex = null;
  if (Object.keys(patch).length) setLocal(patch);
  push(core, present);
  if ('stateId' in patch) syncTool(core);
}

export function undo(core: Core): void {
  const s = local();
  if (!s.editing || s.history.past.length === 0) return;
  setLocal({ history: undoHistory(s.history) });
  afterHistoryChange(core);
}

export function redo(core: Core): void {
  const s = local();
  if (!s.editing || s.history.future.length === 0) return;
  setLocal({ history: redoHistory(s.history) });
  afterHistoryChange(core);
}

/** Shows an assembly without recording it (a gizmo drag in progress). */
export function preview(core: Core, a: Assembly): void {
  if (local().editing) push(core, a);
}

/** Back to the assembly as loaded. One undoable entry. */
export function revert(core: Core): void {
  dispatch(core, { type: 'replace', assembly: local().baseline });
}

/** Adopts an override another feature set while editing (for example an applied assembly file) as one undoable entry. */
export function adoptExternal(core: Core, a: Assembly | null): void {
  const s = local();
  const history = applyEdit(s.history, { type: 'replace', assembly: a ?? { schema_version: 1 } });
  setLocal({ history });
  afterHistoryChange(core);
}

export function setTarget(core: Core, target: EditTarget): void {
  setLocal({ target, stepMessage: null });
  forceView(core);
  syncTool(core);
}

export function selectState(core: Core, stateId: string | null): void {
  setLocal({ stateId });
  if (stateId === null) core.getState().setViewState({ stateId: ASSEMBLED_STATE, stateBlend: undefined });
  forceView(core);
  syncTool(core);
}

/** Selecting a step shows it at progress 0, so its start pose is visible. */
export function selectStep(core: Core, index: number | null): void {
  setLocal({ stepIndex: index, stepMessage: null });
  if (index !== null) core.getState().setViewState({ step: { index, progress: 0 }, explode: 0 });
}

/** Takes the tool back after another feature took it. */
export function resume(core: Core): void {
  setLocal({ lostTool: false });
  forceView(core);
  syncTool(core);
}

// --- Validation -----------------------------------------------------------------------------

export interface DraftCheck {
  /** Schema errors: the draft cannot be saved or downloaded. */
  errors: string[];
  warnings: string[];
}

/** Validates the draft against the schema and the model's parts (shared/validateAssembly.ts). */
export function checkDraft(draft: Assembly, model: Pick<Model, 'parts'>): DraftCheck {
  const v = validateAssembly(cleanAssembly(draft), model);
  if (v.assembly === null) return { errors: v.errors, warnings: [] };
  return { errors: [], warnings: v.warnings };
}

// --- Save, reset, download ------------------------------------------------------------------

export function canSave(core: Core, client: Pick<ApiClient, 'canWrite'> = defaultApi): boolean {
  return client.canWrite && core.getState().source === 'server';
}

function errorText(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'The server did not answer.';
}

/** Saves the draft as the model's assembly, then reloads the model and keeps editing it. */
export async function save(core: Core, client: ApiClient = defaultApi): Promise<boolean> {
  const s = local();
  const model = core.getState().model;
  if (!s.editing || s.busy || !model || !canSave(core, client)) return false;
  const draft = cleanAssembly(s.history.present);
  setLocal({ busy: true, message: null });
  let warnings: string[];
  try {
    warnings = (await client.putAssembly(model.id, draft)).warnings;
  } catch (e) {
    setLocal({ busy: false, message: { kind: 'error', title: 'The assembly was not saved', items: [`${errorText(e)} Your changes are still here; try again, or use Download to keep them in a file.`] } });
    return false;
  }
  await reloadAfterWrite(core);
  setLocal({
    message: warnings.length
      ? { kind: 'warning', title: 'Saved with warnings', items: warnings }
      : { kind: 'info', title: 'Saved', items: ['The assembly is stored in the viewer for this model.'] },
  });
  return true;
}

/** Deletes the saved override (after the user confirmed), then reloads. */
export async function resetOverride(core: Core, client: ApiClient = defaultApi): Promise<boolean> {
  const s = local();
  const model = core.getState().model;
  if (!s.editing || s.busy || !model || !canSave(core, client)) return false;
  setLocal({ busy: true, confirm: null, message: null });
  try {
    await client.deleteAssembly(model.id);
  } catch (e) {
    setLocal({ busy: false, message: { kind: 'error', title: 'The saved assembly was not reset', items: [errorText(e)] } });
    return false;
  }
  await reloadAfterWrite(core);
  setLocal({ message: { kind: 'info', title: 'Saved assembly reset', items: ['The model now uses the assembly file that came with it, if any.'] } });
  return true;
}

async function reloadAfterWrite(core: Core): Promise<void> {
  setLocal({ awaitingReload: true, pushed: null, overrideAtEntry: null });
  core.getState().setAssemblyOverride(null);
  await core.getState().reloadModel();
  const c = core.getState();
  if (local().awaitingReload) {
    if (c.status === 'ready' && c.model && c.model.id === local().modelId) startSession(core, true);
    else setLocal({ editing: false, awaitingReload: false });
  }
  setLocal({ busy: false });
}

/** `<slug of the model title>.assembly.json` */
export function downloadName(model: Pick<Model, 'title'>): string {
  return `${slugify(model.title, 'model')}.assembly.json`;
}

/** The text of the downloaded file. An empty draft is `{"schema_version": 1}`. */
export function draftFileText(draft: Assembly): string {
  return `${JSON.stringify(cleanAssembly(draft), null, 2)}\n`;
}

export function download(core: Core): void {
  const s = local();
  const model = core.getState().model;
  if (!s.editing || !model) return;
  const blob = new Blob([draftFileText(s.history.present)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName(model);
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
