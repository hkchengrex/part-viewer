// Compiled JSON Schema validators for model.json and assembly files, with readable messages.

import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import assemblySchemaJson from '../schema/assembly.schema.json' with { type: 'json' };
import modelSchemaJson from '../schema/model.schema.json' with { type: 'json' };

export const assemblySchema: object = assemblySchemaJson;
export const modelSchema: object = modelSchemaJson;

let compiled: { assembly: ValidateFunction; model: ValidateFunction } | null = null;

function validators() {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true, strict: true, verbose: true });
    ajv.addSchema(assemblySchemaJson);
    ajv.addSchema(modelSchemaJson);
    compiled = {
      assembly: ajv.getSchema(assemblySchemaJson.$id)!,
      model: ajv.getSchema(modelSchemaJson.$id)!,
    };
  }
  return compiled;
}

/** "/steps/0/approach/direction" -> "steps[0].approach.direction". */
export function formatJsonPointer(pointer: string, root: string): string {
  if (!pointer) return root;
  let out = '';
  for (const raw of pointer.split('/').slice(1)) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (/^\d+$/.test(seg)) out += `[${seg}]`;
    else if (/^[A-Za-z_$][\w$]*$/.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(seg)}]`;
  }
  return out;
}

/** The pose spec's oneOf, recognised by its schema's description (schemaPath is relative to the $ref). */
function isPoseOneOf(e: ErrorObject): boolean {
  if (e.keyword !== 'oneOf') return false;
  const parent = e.parentSchema as { description?: unknown } | undefined;
  return typeof parent?.description === 'string' && parent.description.startsWith('{translate}');
}

function describe(e: ErrorObject, path: string): string {
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `${path}: missing "${String(p.missingProperty)}"`;
    case 'additionalProperties':
      return `${path}: unknown key "${String(p.additionalProperty)}"`;
    case 'const':
      return `${path}: must be ${JSON.stringify(p.allowedValue)}`;
    case 'enum':
      return `${path}: must be one of ${(p.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`;
    case 'type': {
      const t = String(p.type);
      return `${path}: must be ${/^[aeiou]/.test(t) ? 'an' : 'a'} ${t}`;
    }
    case 'minItems':
    case 'maxItems': {
      const limit = Number(p.limit);
      if (limit === 3 || limit === 16) return `${path}: must have exactly ${limit} numbers`;
      if (e.keyword === 'minItems' && limit === 1) return `${path}: must not be empty`;
      return `${path}: must have ${e.keyword === 'minItems' ? 'at least' : 'at most'} ${limit} items`;
    }
    case 'minLength':
      return `${path}: must not be empty`;
    case 'pattern':
      return `${path}: has an invalid format`;
    case 'oneOf':
      if (isPoseOneOf(e)) {
        return `${path}: must be {"translate": [x, y, z]}, {"rotate": {"axis", "origin", "angle_deg"}, "translate"?} or {"matrix": [16 numbers]}`;
      }
      return `${path}: ${e.message ?? 'is invalid'}`;
    default:
      return `${path}: ${e.message ?? 'is invalid'}`;
  }
}

/** Turns Ajv errors into one readable line each, without the noise of oneOf branches. */
export function formatSchemaErrors(errors: ErrorObject[] | null | undefined, root: string): string[] {
  if (!errors || errors.length === 0) return [];
  const poseOneOf = errors.filter(isPoseOneOf);
  const otherOneOf = errors.filter((e) => e.keyword === 'oneOf' && !isPoseOneOf(e));
  const kept = errors.filter((e) => {
    if (e.keyword === 'oneOf') return poseOneOf.includes(e);
    // Branch errors below a pose spec are summarised by the oneOf message.
    if (poseOneOf.some((o) => e.instancePath === o.instancePath || e.instancePath.startsWith(o.instancePath + '/'))) return false;
    // For other oneOf (null or object), drop the "must be null" branch and keep the useful one.
    if (otherOneOf.some((o) => e.instancePath === o.instancePath && e.keyword === 'type' && (e.params as { type?: string }).type === 'null')) return false;
    return true;
  });
  const lines = kept.map((e) => describe(e, formatJsonPointer(e.instancePath, root)));
  return [...new Set(lines)];
}

/** Schema check of an assembly file. Returns readable errors; empty when valid. */
export function checkAssemblySchema(data: unknown): string[] {
  const v = validators().assembly;
  return v(data) ? [] : formatSchemaErrors(v.errors, 'assembly');
}

/** Schema check of a model.json document. Returns readable errors; empty when valid. */
export function checkModelSchema(data: unknown): string[] {
  const v = validators().model;
  return v(data) ? [] : formatSchemaErrors(v.errors, 'model');
}
