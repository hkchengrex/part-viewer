// Private state of the references feature: which reference objects are shown, in the order added.

import { createStore } from 'zustand/vanilla';
import type { ReferenceKind } from './objects';

export interface ReferencesState {
  items: readonly ReferenceKind[];
  toggle(kind: ReferenceKind): void;
  clear(): void;
}

export const createReferencesStore = () =>
  createStore<ReferencesState>()((set, get) => ({
    items: [],
    toggle(kind) {
      const items = get().items;
      set({ items: items.includes(kind) ? items.filter((k) => k !== kind) : [...items, kind] });
    },
    clear() {
      set({ items: [] });
    },
  }));

export const referencesStore = createReferencesStore();
