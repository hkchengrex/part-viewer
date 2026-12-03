// Store-side work of the recent feature, run from init: keep the list current after a model opens,
// and in a static bundle with exactly one model, open it from the start page.

import type { StoreApi } from 'zustand';
import type { ApiClient } from '../../contract/api';
import type { CoreState } from '../../contract/store';
import type { RecentState } from './store';

export interface AttachRecentOptions {
  store: StoreApi<CoreState>;
  client: Pick<ApiClient, 'canWrite'>;
  recent: StoreApi<RecentState>;
  /** True while the page shows the start page. */
  isHome(): boolean;
  /** Opens a model in place of the start page. */
  openInstead(id: string): void;
}

export function attachRecent({ store, client, recent, isHome, openInstead }: AttachRecentOptions): () => void {
  let disposed = false;

  if (!client.canWrite) {
    void recent
      .getState()
      .refresh()
      .then(() => {
        if (disposed) return;
        const { entries } = recent.getState();
        if (entries.length === 1 && isHome() && store.getState().status === 'empty') openInstead(entries[0].id);
      });
  }

  // Opening a model moves it to the top of the list (the server updates opened_at), and a saved
  // model is new: refresh once each time a model finishes opening.
  const unsubscribe = store.subscribe((s, prev) => {
    if (!client.canWrite || s.status !== 'ready' || !s.model) return;
    if (prev.status === 'ready' && prev.model?.id === s.model.id) return;
    void recent.getState().refresh();
  });

  return () => {
    disposed = true;
    unsubscribe();
  };
}
