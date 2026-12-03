// Maps a set of dropped or picked files to what happens with them (task table of the opening-files
// feature). Classification and refusal messages come from shared/roles.ts and shared/inputSet.ts.

import { classifyInputSet } from '@shared/inputSet';
import type { FileRecord } from '@shared/roles';
import { extensionOf, fileRole } from '@shared/roles';

export const STATIC_CAD_MESSAGE = 'CAD files need the local viewer server. Mesh files (STL, OBJ, GLB) can be opened here.';

/** A file with its name and, for `.json` files, its text. */
export interface DroppedFile<F = File> extends FileRecord {
  file: F;
}

export type DropPlan<F = File> =
  | { action: 'mesh'; meshes: DroppedFile<F>[]; assembly: DroppedFile<F> | null; ignored: DroppedFile<F>[] }
  | { action: 'cad'; cad: DroppedFile<F>; assembly: DroppedFile<F> | null; ignored: DroppedFile<F>[] }
  | { action: 'assembly'; assembly: DroppedFile<F>; ignored: DroppedFile<F>[] }
  | { action: 'refuse'; message: string; ignored: DroppedFile<F>[] };

/** Files with no role (other JSON, unrelated types); refused formats are not among them. */
function ignoredOf<F>(files: readonly DroppedFile<F>[]): DroppedFile<F>[] {
  return files.filter((f) => fileRole(f) === 'ignored');
}

export function planDrop<F>(files: readonly DroppedFile<F>[], opts: { modelOpen: boolean; canWrite: boolean }): DropPlan<F> {
  const set = classifyInputSet(files, { modelOpen: opts.modelOpen });
  if (!set.ok) return { action: 'refuse', message: set.message, ignored: ignoredOf(files) };
  if (set.kind === 'mesh') return { action: 'mesh', meshes: set.meshes, assembly: set.assembly, ignored: set.ignored };
  if (set.kind === 'cad') {
    if (!opts.canWrite) return { action: 'refuse', message: STATIC_CAD_MESSAGE, ignored: set.ignored };
    return { action: 'cad', cad: set.cad, assembly: set.assembly, ignored: set.ignored };
  }
  return { action: 'assembly', assembly: set.assembly, ignored: set.ignored };
}

/** Reads the text of every `.json` file, so its role can be detected. */
export async function toDroppedFiles(files: readonly File[]): Promise<DroppedFile[]> {
  return Promise.all(
    files.map(async (file) => (extensionOf(file.name) === '.json' ? { name: file.name, text: await file.text(), file } : { name: file.name, file })),
  );
}
