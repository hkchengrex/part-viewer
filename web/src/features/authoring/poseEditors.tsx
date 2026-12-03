// Placement and state editors: pick a part, move and rotate it with the gizmo or with numbers.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { Move3d, Plus, Rotate3d, Trash } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { multiply, fromTranslation } from '@shared/math';
import { resolvePoses } from '@shared/poses';
import type { Vec3 } from '@shared/types';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, IconButton, List, ListItem, Row, Select, Stack, Text, TextField, ToggleButton } from '../../ui';
import { commitScreenPose, pivotOf, prepareEdit, screenPose } from './edit';
import { VecFields } from './editors';
import { useAuthoring, useCommittedText } from './hooks';
import { bboxCenter, fromPivotPose, toPivotPose } from './pose';
import { dispatch, selectState } from './session';
import { ROTATE_INCREMENTS, TRANSLATE_INCREMENTS, authoringStore } from './store';

/** The model's parts as a selectable list; selecting mirrors to the core's selection. */
function PartPicker({ marked }: { marked?: (partId: string) => string | null }) {
  const core = useCoreStore();
  const parts = useCore((s) => s.model?.parts ?? []);
  const selected = useCore((s) => s.selected);
  return (
    <List label="Parts">
      {parts.map((p) => (
        <ListItem key={p.id} buttonLabel={p.label} selected={selected === p.id} detail={marked?.(p.id) ?? undefined} onClick={() => core.getState().setSelected(p.id)}>
          {p.label}
        </ListItem>
      ))}
    </List>
  );
}

const translateOptions = TRANSLATE_INCREMENTS.map((v) => ({ value: String(v), label: v === 0 ? 'Off' : `${v} mm` }));
const rotateOptions = ROTATE_INCREMENTS.map((v) => ({ value: String(v), label: v === 0 ? 'Off' : `${v}°` }));

/** Gizmo mode, increments, numeric position and rotation, and "Move by" for the selected part. */
function TransformEditor({ part, children }: { part: string; children?: ReactNode }) {
  const core = useCoreStore();
  // Re-render when anything that changes the pose on screen changes.
  const [model, view] = useCore(useShallow((s) => [s.model, s.view, s.assemblyOverride] as const));
  const { gizmoMode, translateIncrement, rotateIncrement } = useAuthoring(
    useShallow((s) => ({ gizmoMode: s.gizmoMode, translateIncrement: s.translateIncrement, rotateIncrement: s.rotateIncrement })),
  );
  const [moveBy, setMoveBy] = useState<Vec3>([0, 0, 0]);
  if (!model) return null;
  const info = model.parts.find((p) => p.id === part);
  if (!info) return null;
  const pivot = bboxCenter(info.bbox);
  const pose = resolvePoses(model, core.getState().effectiveAssembly(), view).get(part)?.matrix;
  if (!pose) return null;
  const pp = toPivotPose(pose, pivot);

  const apply = (next: { offset?: Vec3; rotationDeg?: Vec3 }) => {
    prepareEdit(core);
    const current = screenPose(core, part);
    if (!current) return;
    const p0 = toPivotPose(current, pivotOf(core, part));
    commitScreenPose(core, part, fromPivotPose({ offset: next.offset ?? p0.offset, rotationDeg: next.rotationDeg ?? p0.rotationDeg }, pivot));
  };
  const move = () => {
    prepareEdit(core);
    const current = screenPose(core, part);
    if (!current) return;
    commitScreenPose(core, part, multiply(fromTranslation(moveBy), current));
    // Back to 0 so a second press does not silently move again by the same amount.
    setMoveBy([0, 0, 0]);
  };

  return (
    <Stack gap={2} data-transform-editor={part}>
      <Row gap={1}>
        <ToggleButton icon={Move3d} label="Move with the handles" shortcut="w" pressed={gizmoMode === 'translate'} onPressedChange={() => authoringStore.setState({ gizmoMode: 'translate' })} />
        <ToggleButton icon={Rotate3d} label="Rotate with the handles" shortcut="e" pressed={gizmoMode === 'rotate'} onPressedChange={() => authoringStore.setState({ gizmoMode: 'rotate' })} />
        <div style={{ flex: 1, minWidth: 0 }}>
          {gizmoMode === 'translate' ? (
            <Select label="Move increment" inline value={String(translateIncrement)} options={translateOptions} onChange={(v) => authoringStore.setState({ translateIncrement: Number(v) })} />
          ) : (
            <Select label="Rotate increment" inline value={String(rotateIncrement)} options={rotateOptions} onChange={(v) => authoringStore.setState({ rotateIncrement: Number(v) })} />
          )}
        </div>
      </Row>
      <VecFields label="Position offset" unit="mm" value={pp.offset} onChange={(offset) => apply({ offset })} />
      <VecFields label="Rotation" unit="°" value={pp.rotationDeg} onChange={(rotationDeg) => apply({ rotationDeg })} />
      <VecFields label="Move by" unit="mm" value={moveBy} onChange={setMoveBy} />
      <Row gap={2} wrap>
        <Button size="sm" disabled={moveBy.every((v) => v === 0)} onClick={move}>
          Move
        </Button>
        {children}
      </Row>
      <Text variant="small" as="p">
        Rotation turns the part about the centre of its box.
      </Text>
    </Stack>
  );
}

// --- Placements -------------------------------------------------------------------------------

export function PlacementsEditor() {
  const core = useCoreStore();
  const selected = useCore((s) => s.selected);
  const placements = useAuthoring((s) => s.history.present.placements);
  const has = selected !== null && placements?.[selected] !== undefined;
  return (
    <Stack gap={3}>
      <Text variant="small" as="p">
        Where each part belongs in the assembled product. The view shows the assembled state while you edit.
      </Text>
      <PartPicker marked={(id) => (placements?.[id] ? 'placed' : null)} />
      {selected ? (
        <TransformEditor part={selected}>
          <Button size="sm" variant="ghost" disabled={!has} onClick={() => dispatch(core, { type: 'setPlacement', part: selected, pose: null })}>
            Clear placement
          </Button>
        </TransformEditor>
      ) : (
        <Text variant="muted">Click a part, or choose one in the list.</Text>
      )}
    </Stack>
  );
}

// --- States -----------------------------------------------------------------------------------

export function StatesEditor() {
  const core = useCoreStore();
  const selected = useCore((s) => s.selected);
  const states = useAuthoring((s) => s.history.present.states);
  const stateId = useAuthoring((s) => s.stateId);
  const [label, setLabel] = useState('');
  const state = states?.find((s) => s.id === stateId) ?? null;

  const create = () => {
    const text = label.trim();
    if (!text) return;
    const before = new Set((authoringStore.getState().history.present.states ?? []).map((s) => s.id));
    dispatch(core, { type: 'addState', label: text });
    const added = (authoringStore.getState().history.present.states ?? []).find((s) => !before.has(s.id));
    setLabel('');
    if (added) selectState(core, added.id);
  };

  return (
    <Stack gap={3}>
      <Text variant="small" as="p">
        A state poses parts on top of the assembled product, for example a lid that is open. Select a state, then move parts.
      </Text>
      <List label="States">
        <ListItem selected={stateId === null} onClick={() => selectState(core, null)} detail="No poses">
          Assembled
        </ListItem>
        {(states ?? []).map((s) => (
          <ListItem key={s.id} selected={stateId === s.id} detail={`id ${s.id}`} onClick={() => selectState(core, s.id)}>
            {s.label ?? s.id}
          </ListItem>
        ))}
      </List>
      <Row gap={2} align="end">
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField label="New state" placeholder="For example Lid open" value={label} onChange={setLabel} onEnter={create} />
        </div>
        <Button size="sm" icon={Plus} disabled={!label.trim()} onClick={create}>
          Create
        </Button>
      </Row>
      {state && <StateDetails key={state.id} stateId={state.id} label={state.label ?? state.id} />}
      {state && <PartPicker marked={(id) => (state.poses[id] ? 'posed in this state' : null)} />}
      {state &&
        (selected ? (
          <TransformEditor part={selected}>
            <Button
              size="sm"
              variant="ghost"
              disabled={state.poses[selected] === undefined}
              onClick={() => dispatch(core, { type: 'setStatePose', id: state.id, part: selected, pose: null })}
            >
              Reset part in this state
            </Button>
          </TransformEditor>
        ) : (
          <Text variant="muted">Click a part, or choose one in the list, to pose it in this state.</Text>
        ))}
    </Stack>
  );
}

function StateDetails({ stateId, label }: { stateId: string; label: string }) {
  const core = useCoreStore();
  const rename = (text: string) => {
    const t = text.trim();
    if (!t) return;
    const before = authoringStore.getState().history.present.states ?? [];
    const index = before.findIndex((s) => s.id === stateId);
    dispatch(core, { type: 'renameState', id: stateId, label: t });
    const renamed = authoringStore.getState().history.present.states?.[index];
    if (renamed && renamed.id !== stateId) selectState(core, renamed.id);
  };
  const [text, setText, done] = useCommittedText(label, rename);
  return (
    <Row gap={2} align="end">
      <div style={{ flex: 1, minWidth: 0 }} onBlur={done}>
        <TextField label="State name" value={text} onChange={setText} onEnter={done} />
      </div>
      <IconButton
        icon={Trash}
        label="Delete state"
        onClick={() => {
          dispatch(core, { type: 'deleteState', id: stateId });
          selectState(core, null);
        }}
      />
    </Row>
  );
}
