// Internal state shared by the core store and the viewport. Not part of the contract: features use only
// CoreState (web/src/contract/store.ts).

import type { ParsedGlb } from '@shared/glb';
import type { CoreState } from '../contract/store';

export interface CoreInternalState extends CoreState {
  /** Parsed geometry of the open model; set together with `model`. */
  geometry: ParsedGlb | null;
  /** Incremented on every open, reload and close; the viewport aborts its animations when it changes. */
  loadSeq: number;
}
