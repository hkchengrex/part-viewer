// Private state of the dimensions feature: whether the grid and the dimension lines are shown.

import { createStore } from 'zustand/vanilla';

export interface DisplayState {
  grid: boolean;
  dimensions: boolean;
  setGrid(on: boolean): void;
  setDimensions(on: boolean): void;
}

export const createDisplayStore = () =>
  createStore<DisplayState>()((set) => ({
    grid: true,
    dimensions: true,
    setGrid: (grid) => set({ grid }),
    setDimensions: (dimensions) => set({ dimensions }),
  }));

export const displayStore = createDisplayStore();
