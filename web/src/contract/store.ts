// The core store (contracts section 10). One shared zustand store, implemented by the viewer core
// behind `createCoreStore` (see core.ts). Features keep private state in their own stores.

import type { Assembly, Model, ViewState } from '@shared/types';

export type { Assembly, Model, ViewState } from '@shared/types';
export type { ResolvedPart } from '@shared/types';

export type CoreStatus = 'empty' | 'loading' | 'exporting' | 'ready' | 'error';

/** The one feature that currently owns canvas clicks, or null for the core (hover and click selection). Orbit stays with the core either way. */
export type CoreTool = null | 'measure' | 'authoring';

export interface CoreState {
  /**
   * 'ready' only once the model's parts are in the scene and posed: a subscriber that sees 'ready'
   * can use getPart, getPartBox, pick and project at once. window.__pv.whenReady() resolves after
   * the first frame drawn in that state.
   */
  status: CoreStatus;
  error: string | null;
  model: Model | null;
  /** 'server': loaded by id through the API client; 'local': built in the browser. */
  source: 'server' | 'local' | null;
  /** Part ids; initialised from the assembly's hidden_parts. */
  hidden: ReadonlySet<string>;
  isolated: string | null;
  hovered: string | null;
  selected: string | null;
  view: ViewState;
  /** When set, used instead of model.assembly (authoring draft). */
  assemblyOverride: Assembly | null;
  /** The one feature that currently owns canvas pointer input. */
  tool: CoreTool;
  /** assemblyOverride ?? model.assembly */
  effectiveAssembly(): Assembly | null;
  openModel(id: string): Promise<void>;
  openLocalModel(model: Model, glb: ArrayBuffer): Promise<void>;
  reloadModel(): Promise<void>;
  closeModel(): void;
  setHidden(partId: string, hidden: boolean): void;
  setIsolated(partId: string | null): void;
  setHovered(partId: string | null): void;
  setSelected(partId: string | null): void;
  setViewState(patch: Partial<ViewState>): void;
  setAssemblyOverride(a: Assembly | null): void;
  setTool(tool: CoreState['tool']): void;
}
