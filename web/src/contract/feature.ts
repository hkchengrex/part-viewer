// Features (contracts section 10). Each feature folder default-exports a Feature from
// web/src/features/<name>/index.ts; the app shell discovers them with import.meta.glob.

import type { FC } from 'react';
import type { StoreApi } from 'zustand';
import type { CoreState } from './store';
import type { Viewport } from './viewport';

/** Toolbar slots, left to right. */
export const TOOLBAR_SLOTS = ['open', 'recent', 'view', 'display', 'tools', 'assembly', 'end'] as const;
export type ToolbarSlot = (typeof TOOLBAR_SLOTS)[number];

/**
 * Left panel slots, top to bottom. The tool slots (`measurements`, `authoring`) come before the long
 * lists: they are empty until their tool is in use, and must then be in view without scrolling.
 */
export const PANEL_SLOTS = ['info', 'measurements', 'authoring', 'parts', 'steps'] as const;
export type PanelSlot = (typeof PANEL_SLOTS)[number];

/** What `init` receives once the viewport exists. */
export interface FeatureInitContext {
  viewport: Viewport;
  store: StoreApi<CoreState>;
}

export interface Feature {
  id: string;
  /** Called once the viewport exists; returns a disposer. */
  init?(ctx: FeatureInitContext): () => void;
  /** Within a slot, entries are sorted by `order` (default 0), then by feature id. */
  toolbar?: { slot: ToolbarSlot; Component: FC; order?: number }[];
  panels?: { slot: PanelSlot; Component: FC; order?: number }[];
  bottomBar?: FC;
}

/** The shape of each module collected by `import.meta.glob('../features/*\/index.ts', { eager: true })`. */
export interface FeatureModule {
  default: Feature;
}
