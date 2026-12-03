// The executable form of contracts section 8: where every part is for a given view state.
//
// Pose of a part = stateOffset * explodeOffset * stepOffset * placement,
// each factor the identity when it does not apply.

import {
  DEG,
  fromAxisAngle,
  fromTranslation,
  identity,
  interpolatePose,
  multiply,
  multiplyAll,
  normalize,
  poseSpecToMatrix,
  scaleVec,
} from './math';
import { ASSEMBLED_STATE, EXPLODE_MAX } from './types';
import type { Assembly, Mat4, Model, ResolvedPart, StateDef, Vec3, ViewState } from './types';

function clamp01(x: number): number {
  if (!(x > 0)) return 0;
  return x > 1 ? 1 : x;
}

/** Map from part id to the index of the step it belongs to. A part listed in several steps keeps its first. */
export function partsInSteps(assembly: Assembly | null): Map<string, number> {
  const out = new Map<string, number>();
  assembly?.steps?.forEach((step, index) => {
    for (const id of step.parts) if (!out.has(id)) out.set(id, index);
  });
  return out;
}

export type ExplodeEntry =
  /** The part has its own `explode` entry. */
  | { source: 'explicit'; direction: Vec3; distance: number }
  /** No entry: the part uses its step's approach direction and distance (translation only). */
  | { source: 'step'; stepIndex: number; direction: Vec3; distance: number }
  /** The part does not move when exploding. */
  | { source: 'none' };

/** How a part moves under the explode factor. Directions are returned as declared (not normalised). */
export function explodeEntry(assembly: Assembly | null, partId: string): ExplodeEntry {
  const explicit = assembly?.explode?.[partId];
  if (explicit) return { source: 'explicit', direction: explicit.direction, distance: explicit.distance };
  const steps = assembly?.steps;
  if (steps) {
    for (let i = 0; i < steps.length; i++) {
      if (!steps[i].parts.includes(partId)) continue;
      const approach = steps[i].approach;
      if (approach) return { source: 'step', stepIndex: i, direction: approach.direction, distance: approach.distance };
      return { source: 'none' };
    }
  }
  return { source: 'none' };
}

export function hasSteps(assembly: Assembly | null): boolean {
  return (assembly?.steps?.length ?? 0) > 0;
}

export function hasStates(assembly: Assembly | null): boolean {
  return (assembly?.states?.length ?? 0) > 0;
}

/**
 * True when the explode factor moves at least one part: an `explode` entry exists, or a step
 * declares an approach (its parts explode along it by the fallback rule).
 */
export function hasExplode(assembly: Assembly | null): boolean {
  if (!assembly) return false;
  if (assembly.explode && Object.keys(assembly.explode).length > 0) return true;
  return (assembly.steps ?? []).some((s) => s.approach !== undefined && s.parts.length > 0);
}

function findState(assembly: Assembly | null, stateId: string): StateDef | undefined {
  if (stateId === ASSEMBLED_STATE) return undefined;
  return assembly?.states?.find((s) => s.id === stateId);
}

function statePose(assembly: Assembly | null, stateId: string, partId: string): Mat4 {
  const spec = findState(assembly, stateId)?.poses[partId];
  return spec ? poseSpecToMatrix(spec) : identity();
}

function explodeOffset(assembly: Assembly | null, partId: string, factor: number): Mat4 {
  if (factor === 0) return identity();
  const entry = explodeEntry(assembly, partId);
  if (entry.source === 'none') return identity();
  return fromTranslation(scaleVec(normalize(entry.direction), entry.distance * factor));
}

/** Offset of a step part at progress u: rotate by angle * (1 - u) about axis through origin, then translate. */
function stepOffset(assembly: Assembly, stepIndex: number, u: number): Mat4 {
  const approach = assembly.steps?.[stepIndex]?.approach;
  if (!approach) return identity();
  const remaining = 1 - u;
  if (remaining === 0) return identity();
  const t = fromTranslation(scaleVec(normalize(approach.direction), approach.distance * remaining));
  if (!approach.rotate) return t;
  const { axis, origin, angle_deg } = approach.rotate;
  return multiply(t, fromAxisAngle(axis, angle_deg * remaining * DEG, origin));
}

/**
 * Resolves the pose and visibility of every part of `model` (contracts section 8).
 *
 * - `placements` place stored geometry in the assembled product.
 * - `view.step`: parts of earlier steps are seated, parts of the current step are offset by their
 *   approach at `progress`, parts of later steps are not visible; parts in no step are visible and seated.
 *   An index past the last step shows everything seated. With `view.step` null every part is seated.
 * - `view.explode` offsets a part along its `explode` entry, or else along its step's approach (translation only).
 * - `view.stateId` applies that state's pose; `view.stateBlend` interpolates from state `from` to `stateId`.
 * - An unknown state id behaves as 'assembled'. Inputs are clamped to 0..1.
 *
 * Hidden and reference parts are the core's concern, not the resolver's: they resolve like any other part.
 */
export function resolvePoses(model: Model, assembly: Assembly | null, view: ViewState): Map<string, ResolvedPart> {
  const out = new Map<string, ResolvedPart>();
  if (!assembly) {
    for (const part of model.parts) out.set(part.id, { matrix: identity(), visible: true });
    return out;
  }

  const stepOf = partsInSteps(assembly);
  const stepCount = assembly.steps?.length ?? 0;
  const explode = Math.min(EXPLODE_MAX, Math.max(0, Number.isFinite(view.explode) ? view.explode : 0));
  let stepIndex = -1;
  let progress = 1;
  if (view.step && stepCount > 0) {
    stepIndex = Math.max(0, Math.floor(view.step.index));
    progress = clamp01(view.step.progress);
    if (stepIndex >= stepCount) {
      stepIndex = -1;
      progress = 1;
    }
  }
  const blend = view.stateBlend;
  const blendT = blend ? clamp01(blend.t) : 1;

  for (const part of model.parts) {
    const id = part.id;
    const placementSpec = assembly.placements?.[id];
    const placement = placementSpec ? poseSpecToMatrix(placementSpec) : identity();

    let visible = true;
    let step = identity();
    const s = stepOf.get(id);
    if (s !== undefined && stepIndex >= 0) {
      if (s === stepIndex) step = stepOffset(assembly, s, progress);
      else if (s > stepIndex) {
        visible = false;
        step = stepOffset(assembly, s, 0);
      }
    }

    const explodeM = explodeOffset(assembly, id, explode);

    let state = statePose(assembly, view.stateId, id);
    if (blend && blendT < 1) {
      state = interpolatePose(statePose(assembly, blend.from, id), state, blendT);
    }

    out.set(id, { matrix: multiplyAll(state, explodeM, step, placement), visible });
  }
  return out;
}
