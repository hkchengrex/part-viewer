// The two factories that web/src/core/index.ts exports and the app shell calls (contracts section 10).
// The viewer core replaces what is behind them and nothing else of the shell.

import type { StoreApi } from 'zustand';
import type { ApiClient } from './api';
import type { CoreState } from './store';
import type { Viewport } from './viewport';

export interface CoreStoreDeps {
  api: ApiClient;
}

export type CreateCoreStore = (deps: CoreStoreDeps) => StoreApi<CoreState>;

export type ViewportHandle = Viewport & { dispose(): void };

export type CreateViewport = (container: HTMLElement, store: StoreApi<CoreState>) => ViewportHandle;

/** What web/src/core/index.ts must export. */
export interface CoreModule {
  createCoreStore: CreateCoreStore;
  createViewport: CreateViewport;
}
