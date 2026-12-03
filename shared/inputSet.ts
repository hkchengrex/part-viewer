// Input-set validation (contracts section 4), shared by the browser and the server.

import { fileRole } from './roles';
import type { FileRecord } from './roles';

export const REFUSE_UNSUPPORTED =
  '3MF files are not supported. Open a CAD file (FCStd, STEP, STP) or mesh files (STL, OBJ, GLB), optionally with an assembly file.';
export const REFUSE_CAD_WITH_MESH =
  'A CAD file cannot be opened together with mesh files. Open either one CAD file or one or more mesh files.';
export const REFUSE_MULTIPLE_CAD = 'Only one CAD file can be opened at a time. Open the CAD files one by one.';
export const REFUSE_MULTIPLE_ASSEMBLY = 'Only one assembly file can be opened at a time.';
export const REFUSE_ASSEMBLY_WITHOUT_MODEL =
  'An assembly file needs an open model. Open the model first, then add the assembly file.';
export const REFUSE_NO_USABLE_FILE =
  'No usable file. Supported formats: FCStd, STEP, STP (CAD), STL, OBJ, GLB (mesh), and assembly files (.assembly.json).';

/** Every refusal message, for tests and for display code that needs to recognise them. */
export const INPUT_SET_REFUSALS = [
  REFUSE_UNSUPPORTED,
  REFUSE_CAD_WITH_MESH,
  REFUSE_MULTIPLE_CAD,
  REFUSE_MULTIPLE_ASSEMBLY,
  REFUSE_ASSEMBLY_WITHOUT_MODEL,
  REFUSE_NO_USABLE_FILE,
] as const;

export type InputSet<F extends FileRecord = FileRecord> =
  /** One CAD file, at most one assembly file. Model kind `cad`. */
  | { ok: true; kind: 'cad'; cad: F; assembly: F | null; ignored: F[] }
  /** One or more mesh files, at most one assembly file. Model kind `mesh`. */
  | { ok: true; kind: 'mesh'; meshes: F[]; assembly: F | null; ignored: F[] }
  /** An assembly file alone, to apply to the open model. */
  | { ok: true; kind: 'assembly'; assembly: F; ignored: F[] }
  | { ok: false; message: string };

/**
 * Classifies a set of files opened together and checks it is a valid input set.
 * `modelOpen` says whether a model is open, which decides whether an assembly file alone is valid.
 * Checks, in order: unsupported formats (3MF), CAD mixed with mesh, more than one CAD file,
 * more than one assembly file, an assembly file alone with no model open, no usable file.
 */
export function classifyInputSet<F extends FileRecord>(files: readonly F[], opts: { modelOpen: boolean }): InputSet<F> {
  const cad: F[] = [];
  const meshes: F[] = [];
  const assemblies: F[] = [];
  const ignored: F[] = [];
  let unsupported = false;
  for (const f of files) {
    switch (fileRole(f)) {
      case 'cad': cad.push(f); break;
      case 'mesh': meshes.push(f); break;
      case 'assembly': assemblies.push(f); break;
      case 'unsupported': unsupported = true; break;
      default: ignored.push(f);
    }
  }
  if (unsupported) return { ok: false, message: REFUSE_UNSUPPORTED };
  if (cad.length > 0 && meshes.length > 0) return { ok: false, message: REFUSE_CAD_WITH_MESH };
  if (cad.length > 1) return { ok: false, message: REFUSE_MULTIPLE_CAD };
  if (assemblies.length > 1) return { ok: false, message: REFUSE_MULTIPLE_ASSEMBLY };
  const assembly = assemblies[0] ?? null;
  if (cad.length === 1) return { ok: true, kind: 'cad', cad: cad[0], assembly, ignored };
  if (meshes.length > 0) return { ok: true, kind: 'mesh', meshes, assembly, ignored };
  if (assembly) {
    if (!opts.modelOpen) return { ok: false, message: REFUSE_ASSEMBLY_WITHOUT_MODEL };
    return { ok: true, kind: 'assembly', assembly, ignored };
  }
  return { ok: false, message: REFUSE_NO_USABLE_FILE };
}
