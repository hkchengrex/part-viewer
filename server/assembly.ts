// Chooses and validates a model's assembly data (contracts section 8). The override, when it exists,
// replaces the input set's assembly file whole. Assembly changes never trigger an export.

import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Assembly, Model } from '../shared/types';
import { utf8Decode } from '../shared/utf8';
import { parseAssemblyText, validateAssembly } from '../shared/validateAssembly';
import { writeFileAtomic } from '../scripts/lib/node';

/** Where an assembly comes from before validation: raw file text, an already parsed value, or none. */
export type AssemblySource = { kind: 'none' } | { kind: 'text'; text: string } | { kind: 'value'; value: unknown };

export interface ChosenAssembly {
  assembly: Assembly | null;
  /** Validator warnings, without the `assembly: ` prefix. */
  warnings: string[];
}

export const ASSEMBLY_WARNING_PREFIX = 'assembly: ';

export function overridePath(overridesDir: string, id: string): string {
  return join(overridesDir, `${id}.json`);
}

/** Reads a file as an assembly source; a missing or unreadable file is `none`. */
export function readAssemblyFile(path: string): AssemblySource {
  try {
    if (!existsSync(path)) return { kind: 'none' };
    return { kind: 'text', text: utf8Decode(new Uint8Array(readFileSync(path))) };
  } catch {
    return { kind: 'none' };
  }
}

export function readOverride(overridesDir: string, id: string): AssemblySource {
  return readAssemblyFile(overridePath(overridesDir, id));
}

/** Validates the chosen source against the model. Invalid data is ignored whole, with a warning. */
export function resolveAssembly(model: Pick<Model, 'parts'>, source: AssemblySource, what = 'The assembly file'): ChosenAssembly {
  if (source.kind === 'none') return { assembly: null, warnings: [] };
  let data: unknown;
  if (source.kind === 'text') {
    const parsed = parseAssemblyText(source.text);
    if ('errors' in parsed) return { assembly: null, warnings: [`${what} is not valid JSON and was ignored.`] };
    data = parsed.data;
  } else {
    data = source.value;
  }
  if (data === null || data === undefined) return { assembly: null, warnings: [] };
  const v = validateAssembly(data, model);
  if (v.assembly === null) return { assembly: null, warnings: [`${what} was ignored: ${v.errors.join('; ')}`] };
  return { assembly: v.assembly, warnings: v.warnings };
}

/** The override when one exists, otherwise the input set's assembly. */
export function chooseAssembly(model: Pick<Model, 'parts'>, overridesDir: string, id: string, input: AssemblySource): ChosenAssembly {
  const override = readOverride(overridesDir, id);
  if (override.kind !== 'none') return resolveAssembly(model, override, 'The saved assembly');
  return resolveAssembly(model, input);
}

/** The served model: `assembly` filled, assembly warnings appended with their prefix. */
export function withAssembly(model: Model, chosen: ChosenAssembly, extraWarnings: string[] = []): Model {
  return {
    ...model,
    assembly: chosen.assembly,
    warnings: [...(model.warnings ?? []), ...extraWarnings, ...chosen.warnings.map((w) => `${ASSEMBLY_WARNING_PREFIX}${w}`)],
  };
}

const KEY_ORDER = [
  '$schema', 'schema_version', 'description', 'reference_parts', 'hidden_parts', 'placements', 'explode', 'steps', 'states',
  'id', 'label', 'title', 'note', 'parts', 'approach', 'poses', 'direction', 'distance', 'rotate', 'translate', 'matrix',
  'axis', 'origin', 'angle_deg',
];

function rank(key: string): number {
  const i = KEY_ORDER.indexOf(key);
  return i < 0 ? KEY_ORDER.length : i;
}

/** A copy with object keys in a stable order: known keys first in schema order, the rest alphabetical. */
export function stableOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableOrder);
  if (typeof value !== 'object' || value === null) return value;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = stableOrder(obj[k]);
  return out;
}

/** Writes the override atomically, pretty-printed with stable key order. */
export function writeOverride(overridesDir: string, id: string, data: unknown): void {
  writeFileAtomic(overridePath(overridesDir, id), `${JSON.stringify(stableOrder(data), null, 2)}\n`);
}

/** Removes the override; true when there was one. */
export function deleteOverride(overridesDir: string, id: string): boolean {
  const p = overridePath(overridesDir, id);
  if (!existsSync(p)) return false;
  unlinkSync(p);
  return true;
}
