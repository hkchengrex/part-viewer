// Private state of the section plane: a display mode, not a pointer tool.

import { createStore } from 'zustand/vanilla';

export type SectionAxis = 'x' | 'y' | 'z';

export interface SectionState {
  enabled: boolean;
  axis: SectionAxis;
  /** Plane position along the axis, in mm. */
  position: number;
  /** Not flipped: the part on the + side of the plane is removed. Flipped: the - side. */
  flipped: boolean;
  /** Extent of the visible parts along the axis; null when nothing is visible. */
  range: { min: number; max: number } | null;
  setEnabled(on: boolean): void;
  setAxis(axis: SectionAxis): void;
  setPosition(mm: number): void;
  flip(): void;
  setRange(range: { min: number; max: number } | null): void;
}

export function clamp(v: number, range: { min: number; max: number } | null): number {
  if (!range) return v;
  return Math.min(range.max, Math.max(range.min, v));
}

export const createSectionStore = () =>
  createStore<SectionState>()((set, get) => ({
    enabled: false,
    axis: 'x',
    position: 0,
    flipped: false,
    range: null,
    setEnabled(enabled) {
      if (enabled === get().enabled) return;
      const { range } = get();
      // A new section starts through the middle of the model.
      set(enabled && range ? { enabled, position: (range.min + range.max) / 2 } : { enabled });
    },
    setAxis(axis) {
      if (axis !== get().axis) set({ axis });
    },
    setPosition(mm) {
      set({ position: clamp(mm, get().range) });
    },
    flip() {
      set({ flipped: !get().flipped });
    },
    setRange(range) {
      const prev = get().range;
      if (prev && range && prev.min === range.min && prev.max === range.max) return;
      if (!prev && !range) return;
      set({ range, position: clamp(get().position, range) });
    },
  }));

export const sectionStore = createSectionStore();
