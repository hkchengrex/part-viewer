// File roles (contracts section 4). Pure: operates on {name, text?} records, no file system or DOM.

import { stripBom } from './utf8';

/** A file as seen by role detection: its name and, for JSON files, its text. */
export interface FileRecord {
  name: string;
  /** The file's text. Only needed for `.json` files that are not named `*.assembly.json`. */
  text?: string;
}

export type FileRole = 'cad' | 'mesh' | 'assembly' | 'unsupported' | 'ignored';

export const CAD_EXTENSIONS = ['.fcstd', '.step', '.stp'] as const;
export const MESH_EXTENSIONS = ['.stl', '.obj', '.glb'] as const;
/** Formats refused with a message instead of being silently ignored. */
export const UNSUPPORTED_EXTENSIONS = ['.3mf'] as const;
export const ASSEMBLY_SUFFIX = '.assembly.json';

/** Top-level keys whose presence marks JSON as an assembly file. */
export const ASSEMBLY_KEYS = ['steps', 'states', 'explode', 'placements', 'reference_parts', 'hidden_parts'] as const;

/** The base name of a path with either separator. */
export function baseName(name: string): string {
  const i = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  return i >= 0 ? name.slice(i + 1) : name;
}

/** Lower-case extension including the dot ('.stl'), or '' when there is none. */
export function extensionOf(name: string): string {
  const base = baseName(name);
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : '';
}

/** The file name without its directory and its last extension. `x.assembly.json` gives `x.assembly`. */
export function fileStem(name: string): string {
  const base = baseName(name);
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(0, i) : base;
}

export function isCadName(name: string): boolean {
  return (CAD_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

export function isMeshName(name: string): boolean {
  return (MESH_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

export function isAssemblyName(name: string): boolean {
  return baseName(name).toLowerCase().endsWith(ASSEMBLY_SUFFIX);
}

/**
 * The content rule for JSON not named `*.assembly.json`: the root is an object with
 * `schema_version === 1` and either at least one assembly key, or no key other than
 * `schema_version`, `$schema` and `description`.
 */
export function isAssemblyJson(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (obj.schema_version !== 1) return false;
  const keys = Object.keys(obj);
  if (keys.some((k) => (ASSEMBLY_KEYS as readonly string[]).includes(k))) return true;
  return keys.every((k) => k === 'schema_version' || k === '$schema' || k === 'description');
}

/** Parses JSON text, tolerating a leading BOM. Returns undefined when the text is not JSON. */
export function parseJsonLoose(text: string): unknown {
  try {
    return JSON.parse(stripBom(text)) as unknown;
  } catch {
    return undefined;
  }
}

/** The role of one file (contracts section 4). Extensions are case-insensitive. */
export function fileRole(file: FileRecord): FileRole {
  const ext = extensionOf(file.name);
  if ((CAD_EXTENSIONS as readonly string[]).includes(ext)) return 'cad';
  if ((MESH_EXTENSIONS as readonly string[]).includes(ext)) return 'mesh';
  if ((UNSUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) return 'unsupported';
  if (ext === '.json') {
    if (isAssemblyName(file.name)) return 'assembly';
    if (file.text !== undefined && isAssemblyJson(parseJsonLoose(file.text))) return 'assembly';
  }
  return 'ignored';
}

/** True when the role of `name` depends on its text, so the caller must read it before classifying. */
export function needsTextForRole(name: string): boolean {
  return extensionOf(name) === '.json' && !isAssemblyName(name);
}
