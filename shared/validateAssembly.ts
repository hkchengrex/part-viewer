// Assembly validation (contracts section 8): schema first, then every referenced part must exist.
// Unknown parts produce a warning and that entry is dropped; the rest still applies.
// A document that fails the schema is rejected whole.

import { vecLength } from './math';
import { checkAssemblySchema } from './schemas';
import { ASSEMBLED_STATE } from './types';
import type { Assembly, Model, PoseSpec, Vec3 } from './types';
import { stripBom } from './utf8';

export type AssemblyValidation =
  | { assembly: Assembly; warnings: string[] }
  | { assembly: null; errors: string[] };

/** Parses assembly file text (a leading BOM is tolerated). */
export function parseAssemblyText(text: string): { data: unknown } | { errors: string[] } {
  try {
    return { data: JSON.parse(stripBom(text)) as unknown };
  } catch (e) {
    return { errors: [`The assembly file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
}

function partIdSet(parts: Iterable<string> | Pick<Model, 'parts'>): Set<string> {
  if (typeof (parts as Pick<Model, 'parts'>).parts !== 'undefined') {
    return new Set((parts as Pick<Model, 'parts'>).parts.map((p) => p.id));
  }
  return new Set(parts as Iterable<string>);
}

function isZero(v: Vec3): boolean {
  return !(vecLength(v) > 0);
}

function checkPose(spec: PoseSpec, where: string, warnings: string[]): void {
  if ('rotate' in spec && isZero(spec.rotate.axis)) warnings.push(`Zero-length rotation axis in ${where}; it does not rotate.`);
}

/**
 * Validates an assembly document against the schema and against the model's part ids.
 *
 * On success returns a cleaned copy: unknown part references removed, a part listed in a second step
 * removed from that step, duplicate and reserved ('assembled') state ids removed, duplicate list
 * entries collapsed. Each removal, and every zero-length direction or axis, adds a warning.
 * `$schema` and `description` are kept unchanged and have no effect.
 *
 * Warnings carry no `assembly: ` prefix; whoever copies them into `model.warnings` adds it.
 */
export function validateAssembly(data: unknown, parts: Iterable<string> | Pick<Model, 'parts'>): AssemblyValidation {
  const errors = checkAssemblySchema(data);
  if (errors.length > 0) return { assembly: null, errors };

  const known = partIdSet(parts);
  const src = JSON.parse(JSON.stringify(data)) as Assembly;
  const warnings: string[] = [];
  const unknown = (id: string, where: string) => warnings.push(`Unknown part "${id}" in ${where}; ignored.`);

  const out: Assembly = { schema_version: 1 };
  if (src.$schema !== undefined) out.$schema = src.$schema;
  if (src.description !== undefined) out.description = src.description;

  for (const key of ['reference_parts', 'hidden_parts'] as const) {
    const list = src[key];
    if (!list) continue;
    const kept: string[] = [];
    for (const id of list) {
      if (!known.has(id)) unknown(id, key);
      else if (!kept.includes(id)) kept.push(id);
    }
    out[key] = kept;
  }

  if (src.placements) {
    out.placements = {};
    for (const [id, spec] of Object.entries(src.placements)) {
      if (!known.has(id)) {
        unknown(id, 'placements');
        continue;
      }
      checkPose(spec, `placements.${id}`, warnings);
      out.placements[id] = spec;
    }
  }

  if (src.explode) {
    out.explode = {};
    for (const [id, spec] of Object.entries(src.explode)) {
      if (!known.has(id)) {
        unknown(id, 'explode');
        continue;
      }
      if (isZero(spec.direction)) warnings.push(`Zero-length direction in explode.${id}; the part does not move.`);
      out.explode[id] = spec;
    }
  }

  if (src.steps) {
    const firstStep = new Map<string, number>();
    out.steps = src.steps.map((step, i) => {
      const where = `steps[${i}] ("${step.title}")`;
      const kept: string[] = [];
      for (const id of step.parts) {
        if (!known.has(id)) {
          unknown(id, where);
          continue;
        }
        const first = firstStep.get(id);
        if (first !== undefined) {
          if (first !== i) warnings.push(`Part "${id}" is in more than one step (steps[${first}] and steps[${i}]); it stays in steps[${first}].`);
          continue;
        }
        firstStep.set(id, i);
        kept.push(id);
      }
      if (step.approach) {
        if (isZero(step.approach.direction)) warnings.push(`Zero-length direction in steps[${i}].approach.`);
        if (step.approach.rotate && isZero(step.approach.rotate.axis)) {
          warnings.push(`Zero-length rotation axis in steps[${i}].approach.rotate; it does not rotate.`);
        }
      }
      return { ...step, parts: kept };
    });
  }

  if (src.states) {
    const seen = new Set<string>();
    out.states = [];
    for (const state of src.states) {
      if (state.id === ASSEMBLED_STATE) {
        warnings.push(`State id "${ASSEMBLED_STATE}" is reserved for the assembled product; that state is ignored.`);
        continue;
      }
      if (seen.has(state.id)) {
        warnings.push(`Duplicate state id "${state.id}"; the later one is ignored.`);
        continue;
      }
      seen.add(state.id);
      const poses: Record<string, PoseSpec> = {};
      for (const [id, spec] of Object.entries(state.poses)) {
        if (!known.has(id)) {
          unknown(id, `state "${state.id}"`);
          continue;
        }
        checkPose(spec, `state "${state.id}" pose of ${id}`, warnings);
        poses[id] = spec;
      }
      out.states.push({ ...state, poses });
    }
  }

  return { assembly: out, warnings };
}

/** Parses and validates assembly file text in one go. A JSON syntax error is reported in `errors`. */
export function validateAssemblyText(text: string, parts: Iterable<string> | Pick<Model, 'parts'>): AssemblyValidation {
  const parsed = parseAssemblyText(text);
  if ('errors' in parsed) return { assembly: null, errors: parsed.errors };
  return validateAssembly(parsed.data, parts);
}
