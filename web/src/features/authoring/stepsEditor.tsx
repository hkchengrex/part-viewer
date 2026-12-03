// Steps editor: list with add, delete, duplicate and reorder; per step title, note, parts, approach.

import { ArrowDown, ArrowUp, Copy, Minus, Plus, Trash } from 'lucide-react';
import type { Approach, Step, Vec3 } from '@shared/types';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, Checkbox, IconButton, List, ListItem, Notice, NumberField, Row, Stack, Text, TextField } from '../../ui';
import { refuseStepPart } from './draft';
import { DirectionFields, VecFields, formatDirection } from './editors';
import { useAuthoring, useCommittedText } from './hooks';
import { dispatch, selectStep } from './session';
import { authoringStore } from './store';
import { formatMm } from '@shared/format';

export function StepsEditor() {
  const core = useCoreStore();
  const steps = useAuthoring((s) => s.history.present.steps) ?? [];
  const index = useAuthoring((s) => s.stepIndex);
  const message = useAuthoring((s) => s.stepMessage);
  const step = index !== null ? steps[index] : undefined;

  const add = () => {
    dispatch(core, { type: 'addStep' });
    selectStep(core, (authoringStore.getState().history.present.steps?.length ?? 1) - 1);
  };
  const move = (by: -1 | 1) => {
    if (index === null) return;
    dispatch(core, { type: 'moveStep', index, by });
    const to = index + by;
    if (to >= 0 && to < steps.length) selectStep(core, to);
  };

  return (
    <Stack gap={3}>
      <Text variant="small" as="p">
        Steps in assembly order. Each part belongs to at most one step. Selecting a step shows its start.
      </Text>
      {steps.length > 0 ? (
        <List label="Steps">
          {steps.map((s, i) => (
            <ListItem key={i} selected={index === i} detail={s.parts.length ? `${s.parts.length} part${s.parts.length === 1 ? '' : 's'}` : 'No parts yet'} onClick={() => selectStep(core, i)}>
              {`${i + 1}. ${s.title || 'Untitled step'}`}
            </ListItem>
          ))}
        </List>
      ) : (
        <Text variant="muted">No steps yet.</Text>
      )}
      <Row gap={1}>
        <Button size="sm" icon={Plus} onClick={add}>
          Add step
        </Button>
        <IconButton icon={ArrowUp} size="sm" label="Move step up" disabled={index === null || index === 0} onClick={() => move(-1)} />
        <IconButton icon={ArrowDown} size="sm" label="Move step down" disabled={index === null || index >= steps.length - 1} onClick={() => move(1)} />
        <IconButton
          icon={Copy}
          size="sm"
          label="Duplicate step"
          disabled={index === null}
          onClick={() => {
            if (index === null) return;
            dispatch(core, { type: 'duplicateStep', index });
            selectStep(core, index + 1);
          }}
        />
        <IconButton
          icon={Trash}
          size="sm"
          label="Delete step"
          disabled={index === null}
          onClick={() => {
            if (index === null) return;
            dispatch(core, { type: 'deleteStep', index });
            selectStep(core, null);
          }}
        />
      </Row>
      {message && (
        <Notice kind="warning" onDismiss={() => authoringStore.setState({ stepMessage: null })}>
          {message}
        </Notice>
      )}
      {step && index !== null && <StepDetails key={index} index={index} step={step} />}
    </Stack>
  );
}

function StepDetails({ index, step }: { index: number; step: Step }) {
  const core = useCoreStore();
  const selected = useCore((s) => s.selected);
  const parts = useCore((s) => s.model?.parts ?? []);
  const labelOf = (id: string) => parts.find((p) => p.id === id)?.label ?? id;
  const [title, setTitle, doneTitle] = useCommittedText(step.title, (title) => dispatch(core, { type: 'updateStep', index, patch: { title } }));
  const [note, setNote, doneNote] = useCommittedText(step.note ?? '', (note) => dispatch(core, { type: 'updateStep', index, patch: { note } }));

  const addSelected = () => {
    if (!selected) return;
    const refusal = refuseStepPart(authoringStore.getState().history.present, index, selected);
    if (refusal) {
      authoringStore.setState({ stepMessage: refusal });
      return;
    }
    authoringStore.setState({ stepMessage: null });
    dispatch(core, { type: 'addStepPart', index, part: selected });
  };

  const setApproach = (approach: Approach | null) => dispatch(core, { type: 'setApproach', index, approach });
  const approach = step.approach;

  return (
    <Stack gap={3} data-step-details={index}>
      <div onBlur={doneTitle}>
        <TextField label="Title" value={title} onChange={setTitle} onEnter={doneTitle} />
      </div>
      <div onBlur={doneNote}>
        <TextField label="Note" multiline rows={2} value={note} onChange={setNote} />
      </div>
      <Stack gap={1}>
        <Text variant="small" as="div">
          Parts
        </Text>
        {step.parts.length > 0 ? (
          <List label="Parts in this step">
            {step.parts.map((id) => (
              <ListItem
                key={id}
                trailing={<IconButton icon={Minus} size="sm" label={`Remove ${labelOf(id)} from this step`} onClick={() => dispatch(core, { type: 'removeStepPart', index, part: id })} />}
              >
                {labelOf(id)}
              </ListItem>
            ))}
          </List>
        ) : (
          <Text variant="muted">No parts in this step.</Text>
        )}
        <Row>
          <Button
            size="sm"
            icon={Plus}
            className="pv-authoring-fit"
            title={selected ? `Add ${labelOf(selected)}` : undefined}
            data-add-step-part=""
            disabled={!selected || step.parts.includes(selected)}
            onClick={addSelected}
          >
            {selected ? `Add ${labelOf(selected)}` : 'Add the selected part'}
          </Button>
        </Row>
      </Stack>
      <Stack gap={2}>
        <Checkbox
          label="Approach motion"
          description={approach ? `${formatDirection(approach.direction)}, ${formatMm(approach.distance)}` : 'Without it the parts appear in place.'}
          checked={approach !== undefined}
          onChange={(on) => setApproach(on ? { direction: [0, 0, 1], distance: 20 } : null)}
        />
        {approach && (
          <>
            <DirectionFields label="Approach direction" value={approach.direction} onChange={(direction) => setApproach({ ...approach, direction })} />
            <NumberField label="Approach distance" unit="mm" value={approach.distance} onChange={(distance) => setApproach({ ...approach, distance })} />
            <Checkbox
              label="Rotate while approaching"
              checked={approach.rotate !== undefined}
              onChange={(on) => {
                const next: Approach = { direction: approach.direction, distance: approach.distance };
                if (on) next.rotate = { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 90 };
                setApproach(next);
              }}
            />
            {approach.rotate && (
              <>
                <VecFields label="Rotation axis" value={approach.rotate.axis} onChange={(axis: Vec3) => setApproach({ ...approach, rotate: { ...approach.rotate!, axis } })} />
                <VecFields label="Rotation origin" unit="mm" value={approach.rotate.origin} onChange={(origin: Vec3) => setApproach({ ...approach, rotate: { ...approach.rotate!, origin } })} />
                <NumberField label="Rotation angle" unit="°" value={approach.rotate.angle_deg} onChange={(angle_deg) => setApproach({ ...approach, rotate: { ...approach.rotate!, angle_deg } })} />
              </>
            )}
          </>
        )}
      </Stack>
    </Stack>
  );
}
