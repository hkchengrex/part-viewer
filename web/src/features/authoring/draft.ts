// The draft assembly and its edits. Every change to the draft goes through `reduceDraft`; `History`
// keeps undo and redo. The draft is always the complete assembly (contracts section 8: an override
// replaces the model's assembly whole), never a patch.

import { slugify } from '@shared/identity';
import { ASSEMBLED_STATE } from '@shared/types';
import type { Approach, Assembly, ExplodeSpec, PoseSpec, Step } from '@shared/types';

export type DraftAction =
  | { type: 'replace'; assembly: Assembly }
  | { type: 'setFlag'; list: 'reference_parts' | 'hidden_parts'; part: string; on: boolean }
  | { type: 'setPlacement'; part: string; pose: PoseSpec | null }
  | { type: 'addState'; label: string }
  | { type: 'renameState'; id: string; label: string }
  | { type: 'deleteState'; id: string }
  | { type: 'setStatePose'; id: string; part: string; pose: PoseSpec | null }
  | { type: 'addStep'; title?: string }
  | { type: 'deleteStep'; index: number }
  | { type: 'duplicateStep'; index: number }
  | { type: 'moveStep'; index: number; by: -1 | 1 }
  | { type: 'updateStep'; index: number; patch: { title?: string; note?: string } }
  | { type: 'setApproach'; index: number; approach: Approach | null }
  | { type: 'addStepPart'; index: number; part: string }
  | { type: 'removeStepPart'; index: number; part: string }
  | { type: 'setExplode'; part: string; spec: ExplodeSpec | null };

export const EMPTY_ASSEMBLY: Readonly<Assembly> = Object.freeze({ schema_version: 1 as const });

export function cloneAssembly(a: Assembly | null | undefined): Assembly {
  return a ? (JSON.parse(JSON.stringify(a)) as Assembly) : { schema_version: 1 };
}

/**
 * A state id from a label: the slug of the label (fallback `state`), made unique among `taken` with
 * `-2`, `-3`, ...; the reserved id `assembled` is never returned.
 */
export function uniqueStateId(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  used.add(ASSEMBLED_STATE);
  const base = slugify(label, 'state');
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  return id;
}

/** The index of the step that holds `part`, or -1. */
export function stepOfPart(a: Assembly, part: string): number {
  return (a.steps ?? []).findIndex((s) => s.parts.includes(part));
}

/** Step title as shown to people: `step 2 "Put the lid on"` (1-based). */
export function describeStep(a: Assembly, index: number): string {
  const title = a.steps?.[index]?.title.trim();
  return title ? `step ${index + 1} "${title}"` : `step ${index + 1}`;
}

/**
 * Why `part` cannot be added to step `index`, or null when it can. A part appears in at most one step
 * (contracts section 8).
 */
export function refuseStepPart(a: Assembly, index: number, part: string): string | null {
  const other = stepOfPart(a, part);
  if (other === -1 || other === index) return null;
  return `"${part}" is already in ${describeStep(a, other)}. Remove it there first.`;
}

/** Moves the item at `index` by `by` places; returns the same array when the move is out of range. */
export function moveItem<T>(list: readonly T[], index: number, by: number): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list.slice();
  const out = list.slice();
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item);
  return out;
}

function withList(a: Assembly, key: 'reference_parts' | 'hidden_parts', part: string, on: boolean): Assembly {
  const list = a[key] ?? [];
  const has = list.includes(part);
  if (has === on) return a;
  const next = on ? [...list, part] : list.filter((p) => p !== part);
  const out: Assembly = { ...a, [key]: next };
  if (next.length === 0) delete out[key];
  return out;
}

function withRecord<T>(a: Assembly, key: 'placements' | 'explode', part: string, value: T | null): Assembly {
  const rec = { ...((a[key] as Record<string, T> | undefined) ?? {}) };
  if (value === null) {
    if (!(part in rec)) return a;
    delete rec[part];
  } else rec[part] = value;
  const out: Assembly = { ...a, [key]: rec };
  if (Object.keys(rec).length === 0) delete out[key];
  return out;
}

function withSteps(a: Assembly, steps: Step[]): Assembly {
  const out: Assembly = { ...a, steps };
  if (steps.length === 0) delete out.steps;
  return out;
}

/** Applies one edit. Returns the same object when the action changes nothing or is refused. */
export function reduceDraft(a: Assembly, action: DraftAction): Assembly {
  switch (action.type) {
    case 'replace':
      return cloneAssembly(action.assembly);
    case 'setFlag':
      return withList(a, action.list, action.part, action.on);
    case 'setPlacement':
      return withRecord(a, 'placements', action.part, action.pose);
    case 'setExplode':
      return withRecord(a, 'explode', action.part, action.spec);
    case 'addState': {
      const states = a.states ?? [];
      const id = uniqueStateId(action.label, states.map((s) => s.id));
      const label = action.label.trim() || id;
      return { ...a, states: [...states, { id, label, poses: {} }] };
    }
    case 'renameState': {
      const states = a.states ?? [];
      const i = states.findIndex((s) => s.id === action.id);
      if (i === -1) return a;
      const label = action.label;
      const id = uniqueStateId(label, states.filter((_, j) => j !== i).map((s) => s.id));
      const next = states.slice();
      next[i] = { ...states[i], id, label };
      return { ...a, states: next };
    }
    case 'deleteState': {
      const states = (a.states ?? []).filter((s) => s.id !== action.id);
      if (states.length === (a.states ?? []).length) return a;
      const out: Assembly = { ...a, states };
      if (states.length === 0) delete out.states;
      return out;
    }
    case 'setStatePose': {
      const states = a.states ?? [];
      const i = states.findIndex((s) => s.id === action.id);
      if (i === -1) return a;
      const poses = { ...states[i].poses };
      if (action.pose === null) {
        if (!(action.part in poses)) return a;
        delete poses[action.part];
      } else poses[action.part] = action.pose;
      const next = states.slice();
      next[i] = { ...states[i], poses };
      return { ...a, states: next };
    }
    case 'addStep': {
      const steps = a.steps ?? [];
      return { ...a, steps: [...steps, { title: action.title ?? `Step ${steps.length + 1}`, parts: [] }] };
    }
    case 'deleteStep': {
      const steps = a.steps ?? [];
      if (!steps[action.index]) return a;
      return withSteps(a, steps.filter((_, i) => i !== action.index));
    }
    case 'duplicateStep': {
      const steps = a.steps ?? [];
      const src = steps[action.index];
      if (!src) return a;
      // A part appears in at most one step, so the copy starts without parts.
      const copy: Step = { ...(JSON.parse(JSON.stringify(src)) as Step), title: `${src.title} (copy)`, parts: [] };
      const next = steps.slice();
      next.splice(action.index + 1, 0, copy);
      return { ...a, steps: next };
    }
    case 'moveStep': {
      const steps = a.steps ?? [];
      const to = action.index + action.by;
      if (!steps[action.index] || to < 0 || to >= steps.length) return a;
      return { ...a, steps: moveItem(steps, action.index, action.by) };
    }
    case 'updateStep': {
      const steps = a.steps ?? [];
      const step = steps[action.index];
      if (!step) return a;
      const s: Step = { ...step };
      if (action.patch.title !== undefined) s.title = action.patch.title;
      if (action.patch.note !== undefined) {
        if (action.patch.note === '') delete s.note;
        else s.note = action.patch.note;
      }
      const next = steps.slice();
      next[action.index] = s;
      return { ...a, steps: next };
    }
    case 'setApproach': {
      const steps = a.steps ?? [];
      const step = steps[action.index];
      if (!step) return a;
      const s: Step = { ...step };
      if (action.approach === null) delete s.approach;
      else s.approach = action.approach;
      const next = steps.slice();
      next[action.index] = s;
      return { ...a, steps: next };
    }
    case 'addStepPart': {
      const steps = a.steps ?? [];
      const step = steps[action.index];
      if (!step || step.parts.includes(action.part) || refuseStepPart(a, action.index, action.part)) return a;
      const next = steps.slice();
      next[action.index] = { ...step, parts: [...step.parts, action.part] };
      return { ...a, steps: next };
    }
    case 'removeStepPart': {
      const steps = a.steps ?? [];
      const step = steps[action.index];
      if (!step || !step.parts.includes(action.part)) return a;
      const next = steps.slice();
      next[action.index] = { ...step, parts: step.parts.filter((p) => p !== action.part) };
      return { ...a, steps: next };
    }
  }
}

/** At least 100 undo entries (the task asks for 100); older ones are dropped. */
export const HISTORY_LIMIT = 200;

export interface History {
  past: Assembly[];
  present: Assembly;
  future: Assembly[];
}

export function createHistory(present: Assembly): History {
  return { past: [], present: cloneAssembly(present), future: [] };
}

/** Records one edit. An edit that changes nothing leaves the history as it is. */
export function applyEdit(h: History, action: DraftAction, limit = HISTORY_LIMIT): History {
  const next = reduceDraft(h.present, action);
  if (next === h.present || sameAssembly(next, h.present)) return h;
  const past = [...h.past, h.present];
  if (past.length > limit) past.splice(0, past.length - limit);
  return { past, present: next, future: [] };
}

export function undo(h: History): History {
  if (h.past.length === 0) return h;
  const past = h.past.slice();
  const present = past.pop()!;
  return { past, present, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (h.future.length === 0) return h;
  const [present, ...future] = h.future;
  return { past: [...h.past, h.present], present, future };
}

/** Deep equality of two assemblies, ignoring key order and empty top-level collections. */
export function sameAssembly(a: Assembly | null, b: Assembly | null): boolean {
  return canonical(a) === canonical(b);
}

/** The draft as written to a file or sent to the server: empty top-level collections left out. */
export function cleanAssembly(a: Assembly): Assembly {
  const out = cloneAssembly(a) as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(out)) {
    if (Array.isArray(v) && v.length === 0) delete out[k];
    else if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) delete out[k];
  }
  return out as unknown as Assembly;
}

function canonical(a: Assembly | null): string {
  return a ? stableStringify(cleanAssembly(a)) : stableStringify({ schema_version: 1 });
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
