// Path resolution and path safety for the server (contracts section 4).
// Absolute paths stay on the server: the helpers here keep them out of messages and keep every
// write and deletion inside the app's own folders.

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { isAbsolutePath } from '../shared/config';
import { baseName, fileStem, isCadName } from '../shared/roles';

/** Turns a native path into the `/`-separated absolute form the server stores. */
export function toSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

/** Normalises an absolute path: resolves dot segments, `/` separators, no trailing slash. */
export function normalizeAbsolute(p: string): string {
  return toSlashes(resolve(p)).replace(/(?<!^[A-Za-z]:)\/+$/, '');
}

export const OPEN_MESSAGES = {
  badBody: 'The request needs a JSON body of the form {"path": "<absolute path>"}.',
  notAbsolute: 'The path must be an absolute path to a CAD file or to a folder holding one.',
  notFound: 'No CAD file or folder was found at that path. Check the path and try again.',
  notCad: 'The file is not a CAD file. Open an FCStd, STEP or STP file, or a folder holding one.',
  folderNoCad: 'The folder contains no CAD file (FCStd, STEP, STP). Open a CAD file or a folder holding exactly one.',
  folderManyCad: (names: string[]) => `The folder contains more than one CAD file: ${names.join(', ')}. Open one of them.`,
} as const;

export type OpenResolution = { ok: true; cad: string } | { ok: false; message: string };

/**
 * Resolves the target of `POST /api/open`: a CAD file, or a folder that directly contains exactly one
 * CAD file. Reads only that one folder's entries; nothing below it.
 */
export function resolveOpenTarget(input: unknown): OpenResolution {
  if (typeof input !== 'string' || input.trim() === '') return { ok: false, message: OPEN_MESSAGES.badBody };
  const raw = input.trim();
  if (!isAbsolutePath(raw)) return { ok: false, message: OPEN_MESSAGES.notAbsolute };
  const abs = normalizeAbsolute(raw);
  let stat;
  try {
    stat = statSync(abs);
  } catch {
    return { ok: false, message: OPEN_MESSAGES.notFound };
  }
  if (stat.isFile()) {
    return isCadName(abs) ? { ok: true, cad: abs } : { ok: false, message: OPEN_MESSAGES.notCad };
  }
  if (!stat.isDirectory()) return { ok: false, message: OPEN_MESSAGES.notFound };
  let names: string[];
  try {
    names = readdirSync(abs, { withFileTypes: true })
      .filter((d) => (d.isFile() || d.isSymbolicLink()) && isCadName(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return { ok: false, message: OPEN_MESSAGES.notFound };
  }
  if (names.length === 0) return { ok: false, message: OPEN_MESSAGES.folderNoCad };
  if (names.length > 1) return { ok: false, message: OPEN_MESSAGES.folderManyCad(names) };
  return { ok: true, cad: `${abs}/${names[0]}` };
}

/** `<CAD file stem>.assembly.json` in the CAD file's folder (contracts section 4). */
export function linkedAssemblyPath(cad: string): string {
  return `${toSlashes(dirname(cad))}/${fileStem(cad)}.assembly.json`;
}

/** True when `target` lies strictly inside `base` (both resolved). */
export function isInside(base: string, target: string): boolean {
  const rel = relative(resolve(base), resolve(target));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/** Deletes `target` (file or folder) only when it is strictly inside one of `allowedBases`. */
export function removeInside(allowedBases: readonly string[], target: string): void {
  if (!allowedBases.some((b) => isInside(b, target))) {
    throw new Error('Refused to delete outside the app folders.');
  }
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}

/** A client file name reduced to something safe to show: base name, no control characters, bounded. */
export function displayFileName(name: string): string {
  const cleaned = baseName(name).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || 'file').slice(0, 200);
}

/** Where an absolute path starts: a drive (optionally as a file URL), or a UNC share. */
const PATH_START = /(?:file:\/{2,3})?(?<![A-Za-z0-9])[A-Za-z]:[\\/]|(?<![\\/:\w])(?:\\\\|\/\/)(?=[^\\/\s])/g;
/** A path ends at a character no Windows path can contain, or where a URL starts in the text. */
const PATH_END = /[\r\n\t"'<>|*?`]|\s[A-Za-z][\w+.-]*:\/\//;

/**
 * Removes one unknown absolute path starting at the beginning of `span` (which ends before the next
 * path or a character no path can contain). Folder names may contain spaces, so the path is taken to
 * run up to its last separator: everything up to there goes, the file name and the rest of the text
 * stay. A message with a `/` later in its prose loses a little text rather than leaking a folder.
 */
function dropFolders(span: string): string {
  const cut = Math.max(span.lastIndexOf('/'), span.lastIndexOf('\\'));
  const rest = span.slice(cut + 1);
  if (rest !== '' && !/^\s/.test(rest)) return rest;
  // The path ends in a separator (a folder): keep that folder's own name only.
  const folder = baseName(span.slice(0, cut).replace(/[\\/]+$/, '')).replace(/^[A-Za-z]:$/, '');
  return (folder || 'folder') + rest;
}

function scrubUnknown(message: string): string {
  const starts = [...message.matchAll(PATH_START)].map((m) => m.index);
  if (starts.length === 0) return message;
  let out = message.slice(0, starts[0]);
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i];
    const nextStart = i + 1 < starts.length ? starts[i + 1] : message.length;
    const endRel = message.slice(from, nextStart).search(PATH_END);
    const end = endRel === -1 ? nextStart : from + endRel;
    out += dropFolders(message.slice(from, end)) + message.slice(end, nextStart);
  }
  return out;
}

/**
 * Removes absolute paths from a message shown to a client (contracts section 9: messages never
 * contain a path). Each known path (for example the CAD file or the data folder) is replaced by its
 * base name; any other drive or UNC path loses everything up to its file name, spaces included.
 */
export function scrubPaths(message: string, known: readonly string[] = []): string {
  let out = message;
  const sorted = [...known].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    for (const variant of new Set([p, toSlashes(p), p.replace(/\//g, '\\')])) {
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(escaped, 'gi'), baseName(variant) || 'file');
    }
  }
  return scrubUnknown(out);
}
