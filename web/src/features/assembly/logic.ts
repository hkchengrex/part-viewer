// Pure rules of assembly playback: what the bottom bar can show, how the scrubber maps to steps, and
// how the view follows an assembly that changed underneath it (task 5). No Three.js, no store.

import { hasExplode, hasStates, hasSteps } from '@shared/poses';
import { ASSEMBLED_STATE } from '@shared/types';
import type { Assembly, Model, ViewState } from '@shared/types';

/** Prefix of assembly validation warnings in `model.warnings` (contracts section 6). */
export const ASSEMBLY_WARNING_PREFIX = 'assembly: ';

/** Duration of one step while playing, and of one step jump. */
export const STEP_MS = 1200;
/** Pause between two steps while playing. */
export const STEP_PAUSE_MS = 400;
/** Duration of a state change. */
export const STATE_MS = 400;

export interface PlaybackData {
  steps: boolean;
  states: boolean;
  explode: boolean;
}

export function playbackData(assembly: Assembly | null): PlaybackData {
  return { steps: hasSteps(assembly), states: hasStates(assembly), explode: hasExplode(assembly) };
}

export function hasPlaybackData(assembly: Assembly | null): boolean {
  const d = playbackData(assembly);
  return d.steps || d.states || d.explode;
}

export function stepCount(assembly: Assembly | null): number {
  return assembly?.steps?.length ?? 0;
}

/** "Step 2 of 5". */
export function formatStepLabel(index: number, count: number): string {
  return `Step ${index + 1} of ${count}`;
}

/** "1 step", "3 steps". */
export function formatStepCount(n: number): string {
  return n === 1 ? '1 step' : `${n} steps`;
}

/** "1 part", "3 parts". */
export function formatPartCount(n: number): string {
  return n === 1 ? '1 part' : `${n} parts`;
}

/** "50 %": the explode factor as shown next to the slider. */
export function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)} %`;
}

/** The scrubber position (0 to count) of a step position. */
export function scrubPosition(step: ViewState['step'], count: number): number {
  if (!step || count === 0) return 0;
  if (step.index >= count) return count;
  return Math.min(count, Math.max(0, step.index + clamp01(step.progress)));
}

/** The step position of a scrubber value: the integer part is the step, the rest its progress. */
export function stepAtPosition(position: number, count: number): { index: number; progress: number } {
  if (count === 0) return { index: 0, progress: 0 };
  const p = Math.min(count, Math.max(0, Number.isFinite(position) ? position : 0));
  if (p >= count) return { index: count - 1, progress: 1 };
  const index = Math.floor(p);
  return { index, progress: p - index };
}

/** The assembly warnings of a model, without their prefix. */
export function assemblyWarnings(model: Model | null): string[] {
  return (model?.warnings ?? []).filter((w) => w.startsWith(ASSEMBLY_WARNING_PREFIX)).map((w) => w.slice(ASSEMBLY_WARNING_PREFIX.length));
}

export function stateExists(assembly: Assembly | null, stateId: string): boolean {
  return stateId === ASSEMBLED_STATE || (assembly?.states ?? []).some((s) => s.id === stateId && s.id !== ASSEMBLED_STATE);
}

/**
 * The change that keeps `view` valid for `assembly`, or null when it already is (task 5): a deleted
 * state falls back to "Assembled", a step index past the end clamps to the last step (seated), step
 * mode ends when there are no steps, and the explode factor returns to 0 when nothing explodes.
 */
export function reconcileView(view: ViewState, assembly: Assembly | null): Partial<ViewState> | null {
  const patch: Partial<ViewState> = {};
  if (!stateExists(assembly, view.stateId)) {
    patch.stateId = ASSEMBLED_STATE;
    patch.stateBlend = undefined;
  }
  const count = stepCount(assembly);
  if (view.step) {
    if (count === 0) patch.step = null;
    else if (view.step.index >= count) patch.step = { index: count - 1, progress: 1 };
  }
  if (view.explode !== 0 && !hasExplode(assembly)) patch.explode = 0;
  return Object.keys(patch).length > 0 ? patch : null;
}

function clamp01(x: number): number {
  if (!(x > 0)) return 0;
  return x > 1 ? 1 : x;
}
