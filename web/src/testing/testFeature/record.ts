// What the test feature records for the conformance suite, on `window.__pvTestFeature`.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import type { CoreState } from '../../contract/store';
import type { Viewport } from '../../contract/viewport';

export interface TestFeatureRecord {
  inits: number;
  disposes: number;
  initContext: { store: StoreApi<CoreState>; viewport: Viewport } | null;
  /** What the hooks returned inside each component, by place (`toolbar:<slot>`, `panel:<slot>`, `bottom`). */
  hooks: Record<string, { store: StoreApi<CoreState>; viewport: Viewport; status: string }>;
  /** Menu items chosen, by slot. */
  chosen: string[];
  /** The app's own Three.js, for end-to-end page code (works on the dev server and on the built app). */
  THREE: typeof THREE;
}

declare global {
  interface Window {
    __pvTestFeature?: TestFeatureRecord;
  }
}

export function testFeatureRecord(): TestFeatureRecord {
  if (!window.__pvTestFeature) window.__pvTestFeature = { inits: 0, disposes: 0, initContext: null, hooks: {}, chosen: [], THREE };
  return window.__pvTestFeature;
}
