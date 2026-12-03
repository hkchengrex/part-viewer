// The test hook (contracts section 10): window.__pv = { store, viewport, whenReady }.
// whenReady() resolves once the model that is loading (or, when nothing is loading, the current model)
// has drawn its first frame, and rejects if that load fails. Call it again after each load.

import type { StoreApi } from 'zustand';
import type { CoreState } from '../contract/store';
import type { Viewport } from '../contract/viewport';

export interface PvTestHook {
  store: StoreApi<CoreState>;
  viewport: Viewport;
  whenReady(): Promise<void>;
}

/** Present only with `?testFeature=1`: lets the conformance suite unmount the app. */
export interface PvShellTestHook {
  unmount(): void;
}

declare global {
  interface Window {
    __pv?: PvTestHook;
    __pvShell?: PvShellTestHook;
  }
}

/** Resolves after the next rendered frame. */
export function nextFrame(viewport: Viewport): Promise<void> {
  return new Promise((resolve) => {
    const remove = viewport.onBeforeRender(() => {
      remove();
      // Resolution handlers run after the frame's callback, so after the frame was drawn.
      resolve();
    });
    viewport.requestRender();
  });
}

export function createTestHook(store: StoreApi<CoreState>, viewport: Viewport, syncRoute: () => void): PvTestHook {
  return {
    store,
    viewport,
    whenReady() {
      // A hash set just before this call may not have been handled yet; handle it now.
      syncRoute();
      return new Promise<void>((resolve, reject) => {
        let done = false;
        let unsubscribe: () => void = () => {};
        const check = (s: CoreState) => {
          if (done || s.status === 'loading' || s.status === 'exporting') return;
          done = true;
          unsubscribe();
          if (s.status === 'error') reject(new Error(s.error ?? 'The model could not be opened.'));
          else nextFrame(viewport).then(resolve, reject);
        };
        unsubscribe = store.subscribe(check);
        check(store.getState());
      });
    },
  };
}
