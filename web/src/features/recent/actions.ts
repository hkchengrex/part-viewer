// The recent feature's actions that can close or replace the open model. Each asks the leave guards
// (contracts section 10) first and does nothing when one refuses.

import type { StoreApi } from 'zustand';
import { confirmLeave } from '../../contract/leave';
import type { CoreState } from '../../contract/store';
import { goHome, openRoute, routeModelId } from './navigation';
import type { RecentState } from './store';

/** True when `id` is the model that is open, loading, or named by the route. */
export function isOpenModel(store: StoreApi<CoreState>, id: string): boolean {
  return store.getState().model?.id === id || routeModelId() === id;
}

/** Close model. Resolves false when a guard kept the model open. */
export async function closeOpenModel(store: StoreApi<CoreState>): Promise<boolean> {
  if (!(await confirmLeave())) return false;
  store.getState().closeModel();
  goHome();
  return true;
}

/** Opens a menu entry. Replacing another open model asks first; choosing the open one asks nothing. */
export async function openEntry(store: StoreApi<CoreState>, id: string): Promise<boolean> {
  const replacing = store.getState().status !== 'empty' && !isOpenModel(store, id);
  if (replacing && !(await confirmLeave())) return false;
  openRoute(id);
  return true;
}

export type RemoveOutcome = 'removed' | 'stayed';

/**
 * Removes a model from the viewer. When it is the open model the guards are asked before the request
 * is sent, so a refusal removes nothing. Rejects with the client's error when the request fails.
 */
export async function removeEntry(store: StoreApi<CoreState>, recent: StoreApi<RecentState>, id: string): Promise<RemoveOutcome> {
  const wasOpen = isOpenModel(store, id);
  if (wasOpen && !(await confirmLeave())) return 'stayed';
  await recent.getState().remove(id);
  if (wasOpen) {
    store.getState().closeModel();
    goHome();
  }
  return 'removed';
}
