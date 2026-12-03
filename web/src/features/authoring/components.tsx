// Toolbar toggle, the authoring panel and its shortcuts. Text from the model (part labels, step titles
// and notes) is rendered as text only.

import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { Download, PencilRuler, Redo2, RotateCcw, Save, Undo2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, ConfirmDialog, IconButton, Notice, PanelSection, Row, Select, Stack, Tag, Text, ToggleButton, useShortcut } from '../../ui';
import { sameAssembly } from './draft';
import { PartsEditor, ExplodeEditor } from './editors';
import { StatesEditor, PlacementsEditor } from './poseEditors';
import { StepsEditor } from './stepsEditor';
import {
  answerDiscard,
  canSave,
  checkDraft,
  download,
  enter,
  exit,
  redo,
  requestLeave,
  resetOverride,
  resume,
  revert,
  save,
  setTarget,
  undo,
  wantsTool,
} from './session';
import { authoringStore } from './store';
import type { EditTarget } from './store';

import { useAuthoring } from './hooks';
import './authoring.css';

// --- Toolbar ----------------------------------------------------------------------------------

export function EditAssemblyButton() {
  const core = useCoreStore();
  const ready = useCore((s) => s.status === 'ready');
  const editing = useAuthoring((s) => s.editing);
  const toggle = () => (editing ? requestLeave(core) : enter(core));
  return (
    <>
      <ToggleButton icon={PencilRuler} label="Edit assembly" pressed={editing} onPressedChange={toggle} disabled={!ready && !editing} />
      <LeaveDialogs />
    </>
  );
}

/** The confirmations: leaving edit mode, navigating away, resetting the saved override. */
function LeaveDialogs() {
  const core = useCoreStore();
  const confirm = useAuthoring((s) => s.confirm);
  const busy = useAuthoring((s) => s.busy);
  return (
    <>
      <ConfirmDialog
        open={confirm !== null && confirm.kind !== 'reset'}
        title="Discard unsaved changes?"
        confirmLabel="Discard"
        danger
        onCancel={() => answerDiscard(core, false)}
        onConfirm={() => answerDiscard(core, true)}
      >
        The assembly has changes that are not saved. Discarding them restores the assembly as it was. To keep them, cancel and use Save or Download.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm?.kind === 'reset'}
        title="Reset the saved assembly?"
        confirmLabel="Reset"
        danger
        busy={busy}
        onCancel={() => authoringStore.setState({ confirm: null })}
        onConfirm={() => void resetOverride(core)}
      >
        This deletes the assembly saved in the viewer for this model. The model then uses the assembly file that came with it, if there is one. This cannot be undone.
      </ConfirmDialog>
    </>
  );
}

// --- Panel ------------------------------------------------------------------------------------

const TARGETS: { value: EditTarget; label: string }[] = [
  { value: 'parts', label: 'Parts' },
  { value: 'placements', label: 'Placements' },
  { value: 'states', label: 'States' },
  { value: 'steps', label: 'Steps' },
  { value: 'explode', label: 'Explode' },
];

export function AuthoringPanel() {
  const editing = useAuthoring((s) => s.editing);
  if (!editing) return null;
  return (
    <>
      <EditShortcuts />
      <SessionSection />
      <TargetSection />
    </>
  );
}

function EditShortcuts() {
  const core = useCoreStore();
  const gizmo = () => authoringStore.getState().editing && wantsTool();
  useShortcut('w', () => authoringStore.setState({ gizmoMode: 'translate' }), { when: gizmo });
  useShortcut('e', () => authoringStore.setState({ gizmoMode: 'rotate' }), { when: gizmo });
  useShortcut('Ctrl+z', () => undo(core));
  useShortcut('Ctrl+y', () => redo(core));
  useShortcut('Ctrl+Shift+z', () => redo(core));
  return null;
}

function SessionSection() {
  const core = useCoreStore();
  const model = useCore((s) => s.model);
  const source = useCore((s) => s.source);
  const { present, baseline, canUndo, canRedo, busy, message } = useAuthoring(
    useShallow((s) => ({
      present: s.history.present,
      baseline: s.baseline,
      canUndo: s.history.past.length > 0,
      canRedo: s.history.future.length > 0,
      busy: s.busy,
      message: s.message,
    })),
  );
  const dirty = !sameAssembly(present, baseline);
  const check = useMemo(() => (model ? checkDraft(present, model) : { errors: [], warnings: [] }), [present, model]);
  const blocked = check.errors.length > 0;
  // `source` is read so that the panel follows a reload; canSave reads it from the store.
  const writable = source !== null && canSave(core);

  return (
    <PanelSection
      title="Edit assembly"
      actions={
        <>
          <IconButton icon={Undo2} label="Undo" shortcut="Ctrl+z" size="sm" disabled={!canUndo || busy} onClick={() => undo(core)} />
          <IconButton icon={Redo2} label="Redo" shortcut="Ctrl+y" size="sm" disabled={!canRedo || busy} onClick={() => redo(core)} />
        </>
      }
    >
      <Stack gap={3}>
        <div data-authoring-dirty={dirty ? 'true' : 'false'}>
          {dirty ? <Tag tone="warning">Unsaved changes</Tag> : <Text variant="muted">No unsaved changes</Text>}
        </div>
        <Row gap={2} wrap>
          {writable && (
            <Button variant="primary" size="sm" icon={Save} disabled={blocked || busy || !dirty} onClick={() => void save(core)}>
              Save
            </Button>
          )}
          <Button size="sm" icon={Download} disabled={blocked || busy} onClick={() => download(core)}>
            Download
          </Button>
          <Button size="sm" icon={RotateCcw} disabled={!dirty || busy} onClick={() => revert(core)}>
            Revert
          </Button>
        </Row>
        <Text variant="small" as="p">
          {writable
            ? 'Save stores the assembly in the viewer; Download gives a file to keep with the model.'
            : 'This viewer cannot save here; Download gives a file to keep with the model.'}
        </Text>
        {blocked && (
          <Notice kind="error" title="Save and Download are off: the assembly has errors">
            <IssueList items={check.errors} />
          </Notice>
        )}
        {message && (
          <Notice kind={message.kind} title={message.title} onDismiss={() => authoringStore.setState({ message: null })}>
            <IssueList items={message.items} />
          </Notice>
        )}
        {check.warnings.length > 0 && (
          <Notice kind="warning" title="Problems in the assembly">
            <IssueList items={check.warnings} />
          </Notice>
        )}
        {writable && (
          <Row>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => authoringStore.setState({ confirm: { kind: 'reset' } })}>
              Reset saved override
            </Button>
          </Row>
        )}
      </Stack>
    </PanelSection>
  );
}

function IssueList({ items }: { items: string[] }) {
  if (items.length === 1) return <>{items[0]}</>;
  return (
    <Stack gap={1}>
      {items.map((t, i) => (
        <Text key={i} as="div">
          {t}
        </Text>
      ))}
    </Stack>
  );
}

function TargetSection() {
  const core = useCoreStore();
  const target = useAuthoring((s) => s.target);
  const lostTool = useAuthoring((s) => s.lostTool);
  let editor: ReactNode;
  switch (target) {
    case 'parts':
      editor = <PartsEditor />;
      break;
    case 'placements':
      editor = <PlacementsEditor />;
      break;
    case 'states':
      editor = <StatesEditor />;
      break;
    case 'steps':
      editor = <StepsEditor />;
      break;
    case 'explode':
      editor = <ExplodeEditor />;
      break;
  }
  return (
    <PanelSection title="What to edit">
      <Stack gap={3}>
        <Select label="Edit" value={target} options={TARGETS} onChange={(v) => setTarget(core, v)} />
        {lostTool && (
          <Notice kind="info" title="Editing paused" action={<Button size="sm" onClick={() => resume(core)}>Resume editing</Button>}>
            Another tool is in use, so the move and rotate handles are hidden.
          </Notice>
        )}
        {editor}
      </Stack>
    </PanelSection>
  );
}
