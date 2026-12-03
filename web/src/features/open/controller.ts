// What happens with dropped or picked files: classify, then open a mesh set in the browser, upload a
// CAD set, or apply an assembly file to the open model. Also the import settings and saving a local
// model. Reaches the core store and the API only through the deps it is given.

import type { StoreApi } from 'zustand';
import type { ApiClient } from '../../contract/api';
import { confirmLeave } from '../../contract/leave';
import type { CoreState } from '../../contract/store';
import { parseAssemblyText, validateAssembly } from '@shared/validateAssembly';
import type { Assembly, Model } from '@shared/types';
import { parseGlb } from '@shared/glb';
import { planDrop, toDroppedFiles } from './classify';
import type { DroppedFile } from './classify';
import { DEFAULT_IMPORT_SETTINGS, buildMeshModel } from './convert';
import type { AssemblyInput, ImportSettings, SourceFile } from './convert';
import { MeshReadError, checkFileSizes, checkTriangleCount, readMeshFile, triangleCount } from './meshImport';
import type { AssemblySummary, LocalSession, OpenDialog, OpenStore } from './state';

export interface OpenDeps {
  store: StoreApi<CoreState>;
  api: ApiClient;
  open: OpenStore;
  /** Goes to a hash route. Default: sets `location.hash`. */
  navigate?(hash: string): void;
  /** Lets the page paint (progress) before heavy work. Default: one frame. */
  yieldToPage?(): Promise<void>;
}

/** Above this total size the progress dialog shows at once; below it, only when opening takes a while. */
const IMMEDIATE_PROGRESS_BYTES = 8 * 1024 * 1024;
const PROGRESS_DELAY_MS = 400;

export const TITLE_REFUSED = 'These files cannot be opened';
export const TITLE_UNREADABLE = 'The files could not be opened';
export const TITLE_UPLOAD_FAILED = 'The CAD file could not be opened';
export const TITLE_ASSEMBLY_REFUSED = 'The assembly file cannot be applied';
export const TITLE_SAVE_FAILED = 'The model could not be saved';
export const PROGRESS_UPLOAD = 'Uploading and exporting';
export const PROGRESS_MESH = 'Opening mesh files';

function defaultYield(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 50);
  });
}

function navigateTo(deps: OpenDeps, hash: string): void {
  if (deps.navigate) deps.navigate(hash);
  else window.location.hash = hash;
}

function setDialog(deps: OpenDeps, dialog: OpenDialog | null): void {
  deps.open.setState({ dialog });
}

function refuse(deps: OpenDeps, title: string, message: string, opts: { details?: string[]; ignored?: string[] } = {}): void {
  setDialog(deps, { kind: 'refuse', title, message, details: opts.details ?? [], ignored: opts.ignored ?? [] });
}

function errorMessage(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

export function summarizeAssembly(a: Assembly): AssemblySummary {
  return {
    steps: a.steps?.length ?? 0,
    states: a.states?.length ?? 0,
    placements: Object.keys(a.placements ?? {}).length,
    referenceParts: a.reference_parts?.length ?? 0,
    hiddenParts: a.hidden_parts?.length ?? 0,
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) return bytes.buffer;
  return bytes.slice().buffer as ArrayBuffer;
}

/** True while a dialog is up that a new drop must not replace (progress, an import in flight). */
export function isBusy(open: OpenStore): boolean {
  return open.getState().dialog?.kind === 'progress';
}

/** The local session when it belongs to the model that is open. */
export function currentSession(deps: Pick<OpenDeps, 'store' | 'open'>): LocalSession | null {
  const s = deps.store.getState();
  const session = deps.open.getState().session;
  return session && s.source === 'local' && s.model?.id === session.model.id ? session : null;
}

/** Entry point for dropped and picked files. */
export async function openFiles(files: readonly File[], deps: OpenDeps): Promise<void> {
  if (isBusy(deps.open) || files.length === 0) return;
  deps.open.setState({ dialog: null, notice: null });
  const dropped = await toDroppedFiles(files);
  const s = deps.store.getState();
  const plan = planDrop(dropped, { modelOpen: s.model !== null, canWrite: deps.api.canWrite });
  const ignored = plan.ignored.map((f) => f.name);
  switch (plan.action) {
    case 'refuse':
      refuse(deps, TITLE_REFUSED, plan.message, { ignored });
      return;
    case 'cad':
      if (!(await confirmLeave())) return;
      await uploadCadSet(plan.cad.file, plan.assembly?.file ?? null, ignored, deps);
      return;
    case 'assembly':
      prepareAssembly(plan.assembly, ignored, deps);
      return;
    case 'mesh':
      if (!(await confirmLeave())) return;
      await openMeshSet(plan.meshes, plan.assembly, ignored, deps);
  }
}

const ignoredLine = (name: string) => `${name} was not used: it is not a model, mesh or assembly file.`;

function assemblyInputOf(file: DroppedFile | null): { input: AssemblyInput | null; notes: string[] } {
  if (!file) return { input: null, notes: [] };
  const parsed = parseAssemblyText(file.text ?? '');
  if ('errors' in parsed) return { input: null, notes: [`The assembly file ${file.name} was ignored: ${parsed.errors.join('; ')}`] };
  return { input: { name: file.name, data: parsed.data }, notes: [] };
}

async function openMeshSet(meshes: DroppedFile[], assemblyFile: DroppedFile | null, ignored: string[], deps: OpenDeps): Promise<void> {
  const tooBig = checkFileSizes(meshes.map((m) => ({ name: m.name, size: m.file.size })));
  if (tooBig) return refuse(deps, TITLE_REFUSED, tooBig, { ignored });

  const yieldToPage = deps.yieldToPage ?? defaultYield;
  const total = meshes.reduce((s, m) => s + m.file.size, 0);
  let progressShown = false;
  let value = 0;
  const showProgress = () => {
    progressShown = true;
    setDialog(deps, { kind: 'progress', title: PROGRESS_MESH, detail: 'Reading and converting the files in this page.', value });
  };
  // Small sets open without any dialog; large ones show progress while they are read.
  const timer = total > IMMEDIATE_PROGRESS_BYTES ? null : setTimeout(showProgress, PROGRESS_DELAY_MS);
  if (!timer) {
    showProgress();
    await yieldToPage();
  }
  const step = (v: number) => {
    value = v;
    if (progressShown) setDialog(deps, { kind: 'progress', title: PROGRESS_MESH, detail: 'Reading and converting the files in this page.', value });
  };

  try {
    const files: SourceFile[] = [];
    for (let i = 0; i < meshes.length; i++) {
      const bytes = new Uint8Array(await meshes[i].file.arrayBuffer());
      files.push(await readMeshFile(meshes[i].name, bytes));
      step((i + 1) / (meshes.length + 1));
      await yieldToPage();
    }
    const triangles = checkTriangleCount(triangleCount(files));
    if (triangles) throw new MeshReadError(triangles);
    const { input, notes } = assemblyInputOf(assemblyFile);
    if (timer) clearTimeout(timer);
    await openSession(deps, { files, assembly: input, assemblyNotes: notes, settings: { ...DEFAULT_IMPORT_SETTINGS } });
    setDialog(deps, null);
    const lines = [
      ...ignored.map(ignoredLine),
      ...notes,
      ...(deps.open.getState().session?.model.warnings ?? []).map((w) => w.replace(/^assembly: /, '')),
    ];
    const modelId = deps.open.getState().session?.model.id;
    if (lines.length && modelId) deps.open.setState({ notice: { modelId, title: 'Opened with notes', lines } });
  } catch (e) {
    if (timer) clearTimeout(timer);
    refuse(deps, TITLE_UNREADABLE, errorMessage(e), { ignored });
  }
}

/** Builds the model from a session and opens it as the local model. */
async function openSession(deps: OpenDeps, session: Omit<LocalSession, 'model' | 'glb'>): Promise<void> {
  const built = buildMeshModel(session.files, session.assembly, session.settings);
  const model: Model = { ...built.model, warnings: [...built.model.warnings, ...session.assemblyNotes.map((n) => `assembly: ${n}`)] };
  deps.open.setState({ session: { ...session, model, glb: built.glb } });
  await deps.store.getState().openLocalModel(model, toArrayBuffer(built.glb));
}

/**
 * Closes the dialog the user just confirmed, then asks the leave guards whether the open model may be
 * replaced (a guard may show its own dialog). False: nothing happens.
 */
async function mayLeave(deps: OpenDeps): Promise<boolean> {
  setDialog(deps, null);
  return confirmLeave();
}

function prepareAssembly(file: DroppedFile, ignored: string[], deps: OpenDeps): void {
  const s = deps.store.getState();
  const model = s.model;
  if (!model) return refuse(deps, TITLE_REFUSED, 'An assembly file needs an open model.', { ignored });
  const parsed = parseAssemblyText(file.text ?? '');
  if ('errors' in parsed) return refuse(deps, TITLE_ASSEMBLY_REFUSED, `${file.name} cannot be used.`, { details: parsed.errors, ignored });
  const v = validateAssembly(parsed.data, model);
  if (v.assembly === null) return refuse(deps, TITLE_ASSEMBLY_REFUSED, `${file.name} does not match the assembly file format.`, { details: v.errors, ignored });

  let target: 'server' | 'local' | 'memory';
  if (s.source === 'server') target = deps.api.canWrite ? 'server' : 'memory';
  else if (currentSession(deps)) target = 'local';
  else return refuse(deps, TITLE_ASSEMBLY_REFUSED, 'This model was not opened from files in this page. Drop its mesh files again, then add the assembly file.', { ignored });

  setDialog(deps, {
    kind: 'confirm-assembly',
    fileName: file.name,
    data: parsed.data,
    assembly: v.assembly,
    summary: summarizeAssembly(v.assembly),
    warnings: v.warnings,
    ignored,
    target,
  });
}

/** Applies the assembly file of the confirmation dialog. */
export async function confirmAssembly(deps: OpenDeps): Promise<void> {
  const dialog = deps.open.getState().dialog;
  if (dialog?.kind !== 'confirm-assembly') return;
  const s = deps.store.getState();
  const model = s.model;
  if (!model) return setDialog(deps, null);
  // The file replaces the model's whole assembly, including one being edited.
  if (!(await mayLeave(deps))) return;
  setDialog(deps, { kind: 'progress', title: 'Applying the assembly file' });
  try {
    if (dialog.target === 'server') {
      await deps.api.putAssembly(model.id, dialog.data as Assembly);
      setDialog(deps, null);
      await deps.store.getState().reloadModel();
    } else if (dialog.target === 'local') {
      const session = currentSession(deps);
      if (!session) throw new Error('The local model is no longer open.');
      await openSession(deps, { files: session.files, assembly: { name: dialog.fileName, data: dialog.data }, assemblyNotes: [], settings: session.settings });
      setDialog(deps, null);
    } else {
      // A served model in read-only mode: rebuild it in memory with the new assembly.
      const res = await fetch(deps.api.glbUrl(model.id, model.fingerprint));
      if (!res.ok) throw new Error(`The model geometry could not be loaded (HTTP ${res.status}).`);
      const glb = await res.arrayBuffer();
      parseGlb(glb);
      const warnings = [...model.warnings.filter((w) => !w.startsWith('assembly: ')), ...dialog.warnings.map((w) => `assembly: ${w}`)];
      setDialog(deps, null);
      await deps.store.getState().openLocalModel({ ...model, assembly: dialog.assembly, warnings }, glb);
    }
  } catch (e) {
    refuse(deps, TITLE_ASSEMBLY_REFUSED, errorMessage(e));
  }
}

/**
 * Uploads a CAD set without asking (the leave guards were consulted), waits for the export, then opens
 * the model. When the server answers with the id of the model already open (the same file dropped
 * again, for a new assembly file or a fresh export), the hash stays the same, so reload it here.
 */
async function uploadCadSet(cad: File, assembly: File | null, ignored: string[], deps: OpenDeps): Promise<void> {
  setDialog(deps, {
    kind: 'progress',
    title: PROGRESS_UPLOAD,
    detail: `${cad.name} is being converted for viewing. Large models can take a minute.`,
  });
  try {
    const { id } = await deps.api.upload(assembly ? [cad, assembly] : [cad]);
    setDialog(deps, null);
    const s = deps.store.getState();
    if (s.source === 'server' && s.model?.id === id) await s.reloadModel();
    else navigateTo(deps, `#/m/${encodeURIComponent(id)}`);
    if (ignored.length) deps.open.setState({ notice: { modelId: id, title: 'Opened with notes', lines: ignored.map(ignoredLine) } });
  } catch (e) {
    refuse(deps, TITLE_UPLOAD_FAILED, errorMessage(e));
  }
}

/** Converts the kept files again with new settings and reopens the local model. */
export async function applyImportSettings(settings: ImportSettings, deps: OpenDeps): Promise<void> {
  const session = currentSession(deps);
  if (!session) return setDialog(deps, null);
  if (!(await mayLeave(deps))) return;
  setDialog(deps, { kind: 'progress', title: 'Converting the mesh files' });
  try {
    await (deps.yieldToPage ?? defaultYield)();
    await openSession(deps, { files: session.files, assembly: session.assembly, assemblyNotes: session.assemblyNotes, settings });
    setDialog(deps, null);
  } catch (e) {
    refuse(deps, TITLE_UNREADABLE, errorMessage(e));
  }
}

/** Sends the local model to the server (saveMesh), then opens it there. */
export async function saveLocalModel(deps: OpenDeps): Promise<void> {
  const session = currentSession(deps);
  if (!session || !deps.api.canWrite) return;
  if (!(await mayLeave(deps))) return;
  const assembly = deps.store.getState().effectiveAssembly() ?? undefined;
  const model: Model = { ...session.model, assembly: null, warnings: session.model.warnings.filter((w) => !w.startsWith('assembly: ')) };
  setDialog(deps, { kind: 'progress', title: 'Saving model' });
  try {
    const { id } = await deps.api.saveMesh(model, toArrayBuffer(session.glb), assembly);
    setDialog(deps, null);
    navigateTo(deps, `#/m/${encodeURIComponent(id)}`);
  } catch (e) {
    refuse(deps, TITLE_SAVE_FAILED, errorMessage(e));
  }
}

export function closeDialog(deps: Pick<OpenDeps, 'open'>): void {
  if (!isBusy(deps.open)) deps.open.setState({ dialog: null });
}
