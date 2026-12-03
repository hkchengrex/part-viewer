// Private state of the authoring feature. The core store sees only the draft, through
// setAssemblyOverride; everything else stays here.

import { createStore } from 'zustand/vanilla';
import type { Assembly } from '@shared/types';
import { createHistory } from './draft';
import type { History } from './draft';

export type EditTarget = 'parts' | 'placements' | 'states' | 'steps' | 'explode';
export type GizmoMode = 'translate' | 'rotate';

export const TRANSLATE_INCREMENTS = [0, 0.5, 1, 5] as const;
export const ROTATE_INCREMENTS = [0, 5, 15, 45, 90] as const;

export type ConfirmRequest =
  | { kind: 'leave' }
  | { kind: 'navigate'; hash: string }
  /** Asked by another feature through confirmLeave(); `resolve` gives the guard's answer. */
  | { kind: 'guard'; resolve: (leave: boolean) => void }
  | { kind: 'reset' };

export interface PanelMessage {
  kind: 'info' | 'warning' | 'error';
  title: string;
  items: string[];
}

export interface AuthoringState {
  editing: boolean;
  /** The model the session edits. */
  modelId: string | null;
  history: History;
  /** The assembly as loaded when editing started (or after the last save): Revert goes back to it. */
  baseline: Assembly;
  /** The core's override when editing started, put back when leaving without changes. */
  overrideAtEntry: Assembly | null;
  /** The last assembly this feature gave to setAssemblyOverride. */
  pushed: Assembly | null;
  /** Set while a save or reset waits for the model to reload. */
  awaitingReload: boolean;
  target: EditTarget;
  stateId: string | null;
  stepIndex: number | null;
  gizmoMode: GizmoMode;
  translateIncrement: number;
  rotateIncrement: number;
  /** Another feature (or Escape) took the tool while the gizmo needed it. */
  lostTool: boolean;
  confirm: ConfirmRequest | null;
  busy: boolean;
  message: PanelMessage | null;
  /** The last refusal or hint of the steps editor. */
  stepMessage: string | null;
}

export function initialAuthoringState(): AuthoringState {
  const empty: Assembly = { schema_version: 1 };
  return {
    editing: false,
    modelId: null,
    history: createHistory(empty),
    baseline: empty,
    overrideAtEntry: null,
    pushed: null,
    awaitingReload: false,
    target: 'parts',
    stateId: null,
    stepIndex: null,
    gizmoMode: 'translate',
    translateIncrement: 0,
    rotateIncrement: 0,
    lostTool: false,
    confirm: null,
    busy: false,
    message: null,
    stepMessage: null,
  };
}

export const createAuthoringStore = () => createStore<AuthoringState>()(() => initialAuthoringState());

/** The feature's own store (its data only; never a reference to the core store or the viewport). */
export const authoringStore = createAuthoringStore();
