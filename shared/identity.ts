// Titles, slugs and model ids (contracts section 4).

import { sha256Hex } from './hash';
import { fileStem } from './roles';
import { utf8Encode } from './utf8';

/** Title from a file stem: every `_` and `-` becomes a space. */
export function titleFromStem(stem: string): string {
  return stem.replace(/[_-]/g, ' ');
}

/** Title of a mesh set: the first file's stem title, plus ` +N` when there are N more files. */
export function meshSetTitle(fileNames: readonly string[]): string {
  if (fileNames.length === 0) return '';
  const first = titleFromStem(fileStem(fileNames[0]));
  return fileNames.length > 1 ? `${first} +${fileNames.length - 1}` : first;
}

/**
 * Lower-case the text; replace every run of characters outside [a-z0-9] with one `-`;
 * trim `-` from both ends; if the result is empty use `fallback` (`model` for a model, `part` for a part).
 */
export function slugify(text: string, fallback: string): string {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || fallback;
}

/** `<slug of title>-<hash8>`: hash8 is the first 8 hex digits of `hashHex`. */
export function modelId(title: string, hashHex: string): string {
  return `${slugify(title, 'model')}-${hashHex.slice(0, 8).toLowerCase()}`;
}

/** The text hashed for a linked model: the absolute CAD path, lower-cased, with `/` separators. */
export function normalizeLinkedPath(absPath: string): string {
  return absPath.replace(/\\/g, '/').toLowerCase();
}

/** Id of a model linked by path: title from the CAD stem, hash of the normalised absolute path. */
export function linkedModelId(absCadPath: string): { id: string; title: string } {
  const title = titleFromStem(fileStem(absCadPath));
  return { id: modelId(title, sha256Hex(utf8Encode(normalizeLinkedPath(absCadPath)))), title };
}

/** Id of an uploaded CAD file: title from the file name's stem, hash of the file's bytes. */
export function uploadModelId(fileName: string, cadBytes: Uint8Array): { id: string; title: string } {
  const title = titleFromStem(fileStem(fileName));
  return { id: modelId(title, sha256Hex(cadBytes)), title };
}

/** Id of a mesh model: hash of the GLB bytes. */
export function meshModelId(title: string, glbBytes: Uint8Array): string {
  return modelId(title, sha256Hex(glbBytes));
}

/** Fixture ids start with this prefix. */
export const FIXTURE_ID_PREFIX = 'fixture-';

export function isFixtureId(id: string): boolean {
  return id.startsWith(FIXTURE_ID_PREFIX);
}

/** True for a string that can be a model id: lower-case letters and digits in `-`-separated runs. */
export function isValidModelId(id: string): boolean {
  return id.length <= 200 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id);
}

/**
 * Makes ids unique in order: the first occurrence keeps its id, later ones get `-2`, `-3`, ...
 * (skipping any suffix that is already taken).
 */
export function uniqueIds(ids: readonly string[]): string[] {
  const taken = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    let candidate = id;
    let n = 2;
    while (taken.has(candidate)) candidate = `${id}-${n++}`;
    taken.add(candidate);
    out.push(candidate);
  }
  return out;
}
