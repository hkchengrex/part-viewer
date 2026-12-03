// Private state of the recent feature: the model list as the data client last returned it.

import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { ApiClient, ModelListEntry } from '../../contract/api';

export interface RecentState {
  entries: ModelListEntry[];
  /** True until the first answer arrives. */
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  /** Calls deleteModel and drops the entry from the list. Rejects with the client's error. */
  remove(id: string): Promise<void>;
}

const LIST_ERROR = 'The list of models could not be loaded. Close the menu and open it again to retry.';

export function createRecentStore(client: ApiClient): StoreApi<RecentState> {
  // Answers can arrive out of order; only the latest request may write the list.
  let generation = 0;
  return createStore<RecentState>()((set) => ({
    entries: [],
    loading: true,
    error: null,
    async refresh() {
      const mine = ++generation;
      try {
        const entries = await client.listModels();
        if (mine === generation) set({ entries: Array.isArray(entries) ? entries : [], loading: false, error: null });
      } catch (e) {
        if (mine !== generation) return;
        const message = e instanceof Error && e.message ? e.message : LIST_ERROR;
        set({ loading: false, error: message });
      }
    },
    async remove(id) {
      await client.deleteModel(id);
      generation++;
      set((s) => ({ entries: s.entries.filter((e) => e.id !== id) }));
    },
  }));
}
