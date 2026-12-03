// Hooks for feature components (contracts section 10). The app shell renders every feature component
// inside <FeatureContext.Provider value={{ store, viewport }}>; these hooks read from it.

import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { CoreState } from './store';
import type { Viewport } from './viewport';

export interface FeatureContextValue {
  store: StoreApi<CoreState>;
  viewport: Viewport;
}

export const FeatureContext = createContext<FeatureContextValue | null>(null);
FeatureContext.displayName = 'FeatureContext';

function useFeatureContext(hook: string): FeatureContextValue {
  const ctx = useContext(FeatureContext);
  if (!ctx) {
    throw new Error(
      `${hook}() was called outside the FeatureContext provider. Feature components are rendered by the app shell inside it; in tests wrap them with renderWithFeatureContext().`,
    );
  }
  return ctx;
}

/**
 * Subscribes to the core store and returns the selected value; re-renders when it changes (Object.is).
 * A selector that builds a new object or array on every call must be wrapped in `useShallow` from
 * 'zustand/react/shallow', or it re-renders forever.
 */
export function useCore<T>(selector: (state: CoreState) => T): T {
  const { store } = useFeatureContext('useCore');
  return useStore(store, selector);
}

/** The viewport. Use it in effects and event handlers, not during render. */
export function useViewport(): Viewport {
  return useFeatureContext('useViewport').viewport;
}

/** The core store itself, for calls outside render (getState, setState-free actions, subscribe). */
export function useCoreStore(): StoreApi<CoreState> {
  return useFeatureContext('useCoreStore').store;
}
