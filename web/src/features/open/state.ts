// Private state of the opening-files feature: which dialog is up, the drop overlay, the notice shown
// after opening, and the local session (the parsed mesh files kept while a local model is open, so
// its import settings can change without asking for the files again).

import { createStore } from 'zustand/vanilla';
import type { Assembly, Model } from '@shared/types';
import type { AssemblyInput, ImportSettings, SourceFile } from './convert';

export interface AssemblySummary {
  steps: number;
  states: number;
  placements: number;
  referenceParts: number;
  hiddenParts: number;
}

/** Where a confirmed assembly file goes: the server, the local session, or the served model rebuilt in memory. */
export type AssemblyTarget = 'server' | 'local' | 'memory';

export type OpenDialog =
  | { kind: 'refuse'; title: string; message: string; details: string[]; ignored: string[] }
  | {
      kind: 'confirm-assembly';
      fileName: string;
      data: unknown;
      assembly: Assembly;
      summary: AssemblySummary;
      warnings: string[];
      ignored: string[];
      target: AssemblyTarget;
    }
  | { kind: 'progress'; title: string; detail?: string; value?: number }
  | { kind: 'import-settings' };

export interface LocalSession {
  files: SourceFile[];
  assembly: AssemblyInput | null;
  /** Warnings about the assembly file that the model build cannot see (for example invalid JSON). */
  assemblyNotes: string[];
  settings: ImportSettings;
  /** The model as last built and opened, and its GLB (for saving). */
  model: Model;
  glb: Uint8Array;
}

export interface OpenNotice {
  /** The model the notice is about; it shows only while that model is open. */
  modelId: string;
  title: string;
  lines: string[];
}

export interface OpenState {
  dialog: OpenDialog | null;
  dragging: boolean;
  notice: OpenNotice | null;
  session: LocalSession | null;
}

export const createOpenStore = () =>
  createStore<OpenState>()(() => ({ dialog: null, dragging: false, notice: null, session: null }));

export type OpenStore = ReturnType<typeof createOpenStore>;

/** The feature's one private store (it holds this feature's data only). */
export const openStore: OpenStore = createOpenStore();
