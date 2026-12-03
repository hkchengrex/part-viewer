// The two factories the app shell calls (contracts section 10, web/src/contract/core.ts).

import type { CoreModule, CreateCoreStore, CreateViewport } from '../contract/core';
import { createCoreStore as createStoreImpl } from './store';
import { CoreViewport } from './viewport';

export const createCoreStore: CreateCoreStore = (deps) => createStoreImpl(deps);

export const createViewport: CreateViewport = (container, store) => new CoreViewport(container, store);

// Compile-time check that this module has the shape the shell expects.
const _module: CoreModule = { createCoreStore, createViewport };
void _module;
