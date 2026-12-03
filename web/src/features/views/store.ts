// Private state of the views feature: the projection as the toolbar shows it, kept in step with the
// viewport before each frame.

import { createStore } from 'zustand/vanilla';
import type { Projection } from '../../contract/viewport';

export interface ViewsState {
  projection: Projection;
  setProjectionShown(p: Projection): void;
}

export const createViewsStore = () =>
  createStore<ViewsState>()((set, get) => ({
    projection: 'perspective',
    setProjectionShown(projection) {
      if (get().projection !== projection) set({ projection });
    },
  }));

export const viewsStore = createViewsStore();
