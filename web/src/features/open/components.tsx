import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { FileUp, FolderOpen, Save, SlidersHorizontal } from 'lucide-react';
import { api } from '../../contract/api';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, IconButton, Notice, Progress, Select, Stack, Text } from '../../ui';
import { formatSize } from '@shared/format';
import { CAD_EXTENSIONS, MESH_EXTENSIONS, UNSUPPORTED_EXTENSIONS } from '@shared/roles';
import {
  applyImportSettings,
  closeDialog,
  confirmAssembly,
  openFiles,
  saveLocalModel,
} from './controller';
import type { OpenDeps } from './controller';
import { UNIT_LABELS, arrangeApplies, commonDefaults, declaresPlacements, previewBox } from './convert';
import type { ImportSettings, UpAxis, Units } from './convert';
import { openStore } from './state';
import type { AssemblySummary, LocalSession, OpenDialog } from './state';
import './open.css';

const PICKER_ACCEPT = [...CAD_EXTENSIONS, ...MESH_EXTENSIONS, ...UNSUPPORTED_EXTENSIONS, '.json'].join(',');

export const SAVE_LABEL = 'Save model: keeps it in the viewer so it appears under Open recent';
export const IMPORT_SETTINGS_LABEL = 'Import settings';

function useDeps(): OpenDeps {
  const store = useCoreStore();
  return useMemo(() => ({ store, api, open: openStore }), [store]);
}

/** The local session, when the local model that is open came from it. */
function useCurrentSession(): LocalSession | null {
  const session = useStore(openStore, (s) => s.session);
  const localId = useCore((s) => (s.source === 'local' && s.status === 'ready' ? (s.model?.id ?? null) : null));
  return session && localId === session.model.id ? session : null;
}

/** "Open files" in the `open` slot. It also hosts the feature's dialogs, drop overlay and notice. */
export function OpenFilesButton() {
  const deps = useDeps();
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <Button icon={FolderOpen} tooltip="Open a CAD file or mesh files, optionally with an assembly file" onClick={() => input.current?.click()}>
        Open files
      </Button>
      <input
        ref={input}
        className="pv-open-picker"
        type="file"
        multiple
        accept={PICKER_ACCEPT}
        aria-label="Choose files to open"
        tabIndex={-1}
        data-open-picker=""
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void openFiles(files, deps);
        }}
      />
      <OpenDialogs deps={deps} />
      <DropOverlay />
      <OpenNoticeView />
    </>
  );
}

export function ImportSettingsButton() {
  const session = useCurrentSession();
  if (!session) return null;
  return <IconButton icon={SlidersHorizontal} label={IMPORT_SETTINGS_LABEL} onClick={() => openStore.setState({ dialog: { kind: 'import-settings' } })} />;
}

export function SaveModelButton() {
  const deps = useDeps();
  const session = useCurrentSession();
  if (!session || !api.canWrite) return null;
  return <IconButton icon={Save} label={SAVE_LABEL} onClick={() => void saveLocalModel(deps)} />;
}

function DropOverlay() {
  const dragging = useStore(openStore, (s) => s.dragging);
  const modelOpen = useCore((s) => s.model !== null);
  if (!dragging) return null;
  return createPortal(
    <div className="pv-open-drop" data-open-drop-overlay="">
      <div className="pv-open-drop-card">
        <EmptyState icon={FileUp} title="Drop files to open them">
          {api.canWrite
            ? 'A CAD file (FCStd, STEP, STP) or mesh files (STL, OBJ, GLB), each optionally with an assembly file.'
            : 'Mesh files (STL, OBJ, GLB), optionally with an assembly file.'}
          {modelOpen && ' An assembly file on its own is applied to the open model.'} 3MF files are not supported.
        </EmptyState>
      </div>
    </div>,
    document.body,
  );
}

function OpenNoticeView() {
  const notice = useStore(openStore, (s) => s.notice);
  const modelId = useCore((s) => (s.status === 'ready' ? (s.model?.id ?? null) : null));
  if (!notice || notice.modelId !== modelId) return null;
  return createPortal(
    <div className="pv-open-notice" data-open-notice="">
      <Notice kind="warning" title={notice.title} onDismiss={() => openStore.setState({ notice: null })}>
        <ul className="pv-open-list">
          {notice.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </Notice>
    </div>,
    document.body,
  );
}

function IgnoredList({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div>
      <Text variant="muted">Not used, because they are not model, mesh or assembly files:</Text>
      <ul className="pv-open-list">
        {names.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

function OpenDialogs({ deps }: { deps: OpenDeps }) {
  const dialog = useStore(openStore, (s) => s.dialog);
  const session = useCurrentSession();
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'refuse':
      return <RefuseDialog dialog={dialog} onClose={() => closeDialog(deps)} />;
    case 'confirm-assembly':
      return (
        <ConfirmDialog
          open
          title="Apply the assembly file?"
          confirmLabel="Apply"
          onConfirm={() => void confirmAssembly(deps)}
          onCancel={() => closeDialog(deps)}
        >
          <Text variant="strong">{dialog.fileName}</Text>
          <Counts summary={dialog.summary} />
          {dialog.warnings.length > 0 && (
            <Notice kind="warning" title="Warnings">
              <ul className="pv-open-list">
                {dialog.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}
          <IgnoredList names={dialog.ignored} />
          <p>This replaces the model's whole assembly, not parts of it.</p>
          {dialog.target === 'server' && <p>The viewer keeps it with the model.</p>}
          {dialog.target !== 'server' && <p>It applies in this page only.</p>}
        </ConfirmDialog>
      );
    case 'progress':
      return <ProgressDialog title={dialog.title} detail={dialog.detail} value={dialog.value} />;
    case 'import-settings':
      return session ? <ImportSettingsDialog session={session} deps={deps} /> : null;
  }
}

function RefuseDialog({ dialog, onClose }: { dialog: Extract<OpenDialog, { kind: 'refuse' }>; onClose(): void }) {
  return (
    <Dialog
      open
      title={dialog.title}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          OK
        </Button>
      }
    >
      <Notice kind="error">{dialog.message}</Notice>
      {dialog.details.length > 0 && (
        <ul className="pv-open-list">
          {dialog.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
      <IgnoredList names={dialog.ignored} />
    </Dialog>
  );
}

function ProgressDialog({ title, detail, value }: { title: string; detail?: string; value?: number }) {
  return (
    <Dialog open title={title} dismissible={false} onClose={() => {}}>
      <Progress label={title} showLabel={false} value={value} detail={detail} />
    </Dialog>
  );
}

const COUNT_ROWS: [keyof AssemblySummary, string][] = [
  ['steps', 'Steps'],
  ['states', 'States'],
  ['placements', 'Placements'],
  ['referenceParts', 'Reference parts'],
  ['hiddenParts', 'Hidden parts'],
];

function Counts({ summary }: { summary: AssemblySummary }) {
  return (
    <dl className="pv-open-counts" aria-label="Assembly contents">
      {COUNT_ROWS.map(([key, label]) => (
        <Row key={key} label={label}>
          {summary[key]}
        </Row>
      ))}
    </dl>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

const UNIT_ORDER: Units[] = ['mm', 'cm', 'm', 'inch'];

function ImportSettingsDialog({ session, deps }: { session: LocalSession; deps: OpenDeps }) {
  const common = commonDefaults(session.files);
  const [units, setUnits] = useState<Units | 'default'>(session.settings.units ?? common.units ?? 'default');
  const [up, setUp] = useState<UpAxis | 'default'>(session.settings.up ?? common.up ?? 'default');
  const [arrange, setArrange] = useState(session.settings.arrange);
  const settings: ImportSettings = { units: units === 'default' ? null : units, up: up === 'default' ? null : up, arrange };
  const box = useMemo(
    () => previewBox(session.files, session.assembly, settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, units, up, arrange],
  );
  const partCount = session.files.reduce((n, f) => n + f.parts.length, 0);
  const placed = session.assembly !== null && declaresPlacements(session.assembly.data);
  const arrangeReason = placed
    ? `Not available: the assembly file ${session.assembly!.name} places the parts.`
    : partCount < 2
      ? 'Not available: there is only one part.'
      : 'Puts the parts in a row along X, 10 mm apart, resting on the ground. The files are not changed.';
  const unitOptions = [
    ...(common.units === null ? [{ value: 'default' as const, label: 'Each file’s default (STL, OBJ: mm; GLB: m)' }] : []),
    ...UNIT_ORDER.map((u) => ({ value: u, label: UNIT_LABELS[u] })),
  ];
  const upOptions = [
    ...(common.up === null ? [{ value: 'default' as const, label: 'Each file’s default (STL, OBJ: Z; GLB: Y)' }] : []),
    { value: 'z' as const, label: 'Z up' },
    { value: 'y' as const, label: 'Y up (glTF convention)' },
  ];
  const close = () => closeDialog(deps);
  return (
    <Dialog
      open
      title="Import settings"
      onClose={close}
      width={460}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={() => void applyImportSettings(settings, deps)}>
            Apply
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        <Text variant="muted">How the mesh files are read. Apply converts them again; the files themselves are not changed.</Text>
        <Select<Units | 'default'> label="Units" value={units} options={unitOptions} onChange={setUnits} />
        <Select<UpAxis | 'default'> label="Up axis" value={up} options={upOptions} onChange={setUp} />
        <Checkbox
          label="Arrange side by side"
          checked={arrange && !placed && partCount > 1}
          disabled={placed || partCount < 2}
          description={arrangeReason}
          onChange={setArrange}
        />
        <div className="pv-open-readout" aria-live="polite" data-open-size-readout="">
          <Text variant="muted">Overall size</Text>
          <Text variant="strong">{formatSize(box)}</Text>
        </div>
        {arrangeApplies(partCount, session.assembly, settings) && <Text variant="small">The layout is stored as placements in the model’s assembly.</Text>}
      </Stack>
    </Dialog>
  );
}
