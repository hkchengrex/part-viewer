// Renders a feature component the way the app shell does: inside the FeatureContext provider, with a
// store and a viewport. For component tests in jsdom (start the test file with
// `// @vitest-environment jsdom`).

import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StoreApi } from 'zustand';
import { FeatureContext } from '../contract/hooks';
import type { CoreState } from '../contract/store';
import type { Viewport } from '../contract/viewport';
import { FakeViewport } from './fakeViewport';
import { createTestStore } from './testStore';

export interface RenderOptions {
  /** Default: createTestStore() (fixture-two-boxes open). */
  store?: StoreApi<CoreState>;
  /** Default: a FakeViewport attached to the store. */
  viewport?: Viewport;
}

export interface Rendered {
  container: HTMLElement;
  store: StoreApi<CoreState>;
  viewport: Viewport;
  /** Renders another element in the same root and context. */
  rerender(ui: ReactElement): void;
  /** Runs a state change and lets React finish rendering (for example `act(() => store.getState().setSelected('Lid'))`). */
  act(fn: () => void | Promise<void>): Promise<void>;
  unmount(): void;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function renderWithFeatureContext(ui: ReactElement, opts: RenderOptions = {}): Rendered {
  const store = opts.store ?? createTestStore();
  const viewport = opts.viewport ?? new FakeViewport({ store });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const wrap = (el: ReactElement) => <FeatureContext.Provider value={{ store, viewport }}>{el}</FeatureContext.Provider>;
  act(() => root.render(wrap(ui)));
  return {
    container,
    store,
    viewport,
    rerender(next) {
      act(() => root.render(wrap(next)));
    },
    async act(fn) {
      await act(async () => {
        await fn();
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}
