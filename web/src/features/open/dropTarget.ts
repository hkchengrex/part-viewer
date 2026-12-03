// Window-wide drag and drop of files. A dropped folder contributes the files directly inside it (one
// level, through the entries API); its subfolders are never read.

/** The parts of DataTransfer this code reads, so tests can pass a stand-in. */
export interface DropData {
  types: readonly string[] | DOMStringList;
  files?: FileList | readonly File[];
  items?: DataTransferItemList | readonly DataTransferItemLike[];
}

export interface DataTransferItemLike {
  kind: string;
  getAsFile(): File | null;
  webkitGetAsEntry?(): FileSystemEntry | null;
}

export function carriesFiles(data: DropData | null | undefined): boolean {
  if (!data) return false;
  return Array.from(data.types as ArrayLike<string>).includes('Files');
}

function readAllEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  return new Promise((resolve, reject) => {
    // readEntries returns the entries in batches; an empty batch means the end.
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) resolve(all);
        else {
          all.push(...batch);
          next();
        }
      }, reject);
    next();
  });
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** The files of a drop. Entries must be taken while the drop event runs, so call this synchronously in the handler. */
export function collectDroppedFiles(data: DropData): Promise<File[]> {
  const items = data.items ? Array.from(data.items as ArrayLike<DataTransferItemLike>) : [];
  if (items.length === 0) return Promise.resolve(Array.from((data.files ?? []) as ArrayLike<File>));
  const taken = items
    .filter((i) => i.kind === 'file')
    .map((i) => ({ entry: i.webkitGetAsEntry?.() ?? null, file: i.getAsFile() }));
  return Promise.all(
    taken.map(async ({ entry, file }): Promise<File[]> => {
      if (entry?.isDirectory) {
        const children = await readAllEntries(entry as FileSystemDirectoryEntry);
        return Promise.all(children.filter((c) => c.isFile).map((c) => fileOf(c as FileSystemFileEntry)));
      }
      if (file) return [file];
      if (entry?.isFile) return [await fileOf(entry as FileSystemFileEntry)];
      return [];
    }),
  ).then((lists) => lists.flat());
}

export interface DropHandlers {
  onDragging(dragging: boolean): void;
  onFiles(files: File[]): void;
  /** A folder could not be read. */
  onError(message: string): void;
}

/** Listens for file drags on the whole window. Returns the disposer. */
export function attachDropTarget(target: Window, handlers: DropHandlers): () => void {
  let depth = 0;
  const dataOf = (e: Event) => (e as DragEvent).dataTransfer as DropData | null;
  const onEnter = (e: Event) => {
    if (!carriesFiles(dataOf(e))) return;
    e.preventDefault();
    depth++;
    handlers.onDragging(true);
  };
  const onOver = (e: Event) => {
    const data = dataOf(e);
    if (!carriesFiles(data)) return;
    e.preventDefault();
    if (data && 'dropEffect' in data) (data as DataTransfer).dropEffect = 'copy';
  };
  const onLeave = (e: Event) => {
    if (!carriesFiles(dataOf(e))) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) handlers.onDragging(false);
  };
  const onDrop = (e: Event) => {
    const data = dataOf(e);
    if (!carriesFiles(data)) return;
    e.preventDefault();
    depth = 0;
    handlers.onDragging(false);
    collectDroppedFiles(data!).then(handlers.onFiles, () => handlers.onError('The dropped folder could not be read. Drop the files themselves instead.'));
  };
  target.addEventListener('dragenter', onEnter);
  target.addEventListener('dragover', onOver);
  target.addEventListener('dragleave', onLeave);
  target.addEventListener('drop', onDrop);
  return () => {
    target.removeEventListener('dragenter', onEnter);
    target.removeEventListener('dragover', onOver);
    target.removeEventListener('dragleave', onLeave);
    target.removeEventListener('drop', onDrop);
    handlers.onDragging(false);
  };
}
