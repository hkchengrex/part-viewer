// Parts (reference and hidden flags) and explode editors, plus small shared field groups.

import { Minus, Plus } from 'lucide-react';
import { formatMm, formatNumber } from '@shared/format';
import { explodeEntry } from '@shared/poses';
import type { Vec3 } from '@shared/types';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, Checkbox, IconButton, NumberField, Row, Stack, Tag, Text } from '../../ui';
import { describeStep } from './draft';
import { dispatch } from './session';
import { useAuthoring } from './hooks';

// --- Shared pieces ------------------------------------------------------------------------------

/** Three number fields side by side. */
export function VecFields({ label, value, onChange, unit, decimals = 1 }: { label: string; value: Vec3; onChange(v: Vec3): void; unit?: string; decimals?: number }) {
  const axes = ['X', 'Y', 'Z'] as const;
  return (
    <div role="group" aria-label={label}>
      <Text variant="small" as="div">
        {label}
      </Text>
      <Row gap={1}>
        {axes.map((axis, i) => (
          <div key={axis} style={{ flex: 1, minWidth: 0 }}>
            <NumberField
              label={`${label} ${axis}`}
              hideLabel
              placeholder={axis}
              value={value[i]}
              decimals={decimals}
              unit={unit ?? axis}
              onChange={(n) => {
                const next = [...value] as Vec3;
                next[i] = n;
                onChange(next);
              }}
            />
          </div>
        ))}
      </Row>
    </div>
  );
}

const AXIS_DIRECTIONS: { label: string; v: Vec3 }[] = [
  { label: '+X', v: [1, 0, 0] },
  { label: '-X', v: [-1, 0, 0] },
  { label: '+Y', v: [0, 1, 0] },
  { label: '-Y', v: [0, -1, 0] },
  { label: '+Z', v: [0, 0, 1] },
  { label: '-Z', v: [0, 0, -1] },
];

/** `+X`, `-Z` for an axis direction (any length), otherwise `(x, y, z)`. */
export function formatDirection(v: readonly number[]): string {
  if (v.length === 3) {
    const nonZero = v.map((c, i) => [c, i] as const).filter(([c]) => c !== 0);
    if (nonZero.length === 1) return `${nonZero[0][0] > 0 ? '+' : '-'}${'XYZ'[nonZero[0][1]]}`;
  }
  return `(${v.map((c) => formatNumber(c)).join(', ')})`;
}

/** The six axis buttons plus three number fields for a direction. */
export function DirectionFields({ label, value, onChange }: { label: string; value: Vec3; onChange(v: Vec3): void }) {
  return (
    <Stack gap={1}>
      <Row gap={1} wrap role="group" aria-label={`${label} presets`}>
        {AXIS_DIRECTIONS.map((d) => (
          <Button key={d.label} size="sm" variant={value.every((c, i) => c === d.v[i]) ? 'primary' : 'secondary'} aria-label={`${label} ${d.label}`} onClick={() => onChange(d.v)}>
            {d.label}
          </Button>
        ))}
      </Row>
      <VecFields label={label} value={value} onChange={onChange} />
    </Stack>
  );
}

// --- Parts --------------------------------------------------------------------------------------

export function PartsEditor() {
  const core = useCoreStore();
  const parts = useCore((s) => s.model?.parts ?? []);
  const reference = useAuthoring((s) => s.history.present.reference_parts);
  const hidden = useAuthoring((s) => s.history.present.hidden_parts);
  return (
    <Stack gap={2}>
      <Text variant="small" as="p">
        Reference parts are not printed (bought hardware) and are drawn see-through. Hidden parts are not part of the product and start hidden.
      </Text>
      <div role="list" aria-label="Part flags">
        {parts.map((p) => {
          const isRef = reference?.includes(p.id) ?? false;
          const isHidden = hidden?.includes(p.id) ?? false;
          return (
            <div role="listitem" key={p.id} data-part-flags={p.id}>
              <Stack gap={1}>
                <Row gap={2} wrap>
                  <Text variant="strong" className="pv-authoring-label">{p.label}</Text>
                  {isRef && <Tag tone="accent">reference</Tag>}
                  {isHidden && <Tag>hidden</Tag>}
                </Row>
                <Row gap={3}>
                  <Checkbox label="Reference" checked={isRef} onChange={(on) => dispatch(core, { type: 'setFlag', list: 'reference_parts', part: p.id, on })} />
                  <Checkbox label="Hidden at start" checked={isHidden} onChange={(on) => dispatch(core, { type: 'setFlag', list: 'hidden_parts', part: p.id, on })} />
                </Row>
              </Stack>
            </div>
          );
        })}
      </div>
    </Stack>
  );
}

// --- Explode ------------------------------------------------------------------------------------

export function ExplodeEditor() {
  const core = useCoreStore();
  const parts = useCore((s) => s.model?.parts ?? []);
  const draft = useAuthoring((s) => s.history.present);
  return (
    <Stack gap={3}>
      <Text variant="small" as="p">
        How far each part moves when the view is exploded. A part without a row moves along its step's approach.
      </Text>
      {parts.map((p) => {
        const entry = explodeEntry(draft, p.id);
        return (
          <div key={p.id} data-explode-row={p.id} data-explode-source={entry.source}>
            <Stack gap={1}>
              <Row justify="between">
                <Text variant="strong" className="pv-authoring-label">{p.label}</Text>
                {entry.source === 'explicit' ? (
                  <IconButton icon={Minus} size="sm" label={`Remove explode row of ${p.label}`} onClick={() => dispatch(core, { type: 'setExplode', part: p.id, spec: null })} />
                ) : (
                  <Button
                    size="sm"
                    icon={Plus}
                    onClick={() =>
                      dispatch(core, {
                        type: 'setExplode',
                        part: p.id,
                        spec: entry.source === 'step' ? { direction: [...entry.direction] as Vec3, distance: entry.distance } : { direction: [0, 0, 1], distance: 10 },
                      })
                    }
                  >
                    Add row
                  </Button>
                )}
              </Row>
              {entry.source === 'explicit' ? (
                <>
                  <DirectionFields
                    label={`Direction of ${p.label}`}
                    value={entry.direction}
                    onChange={(direction) => dispatch(core, { type: 'setExplode', part: p.id, spec: { direction, distance: entry.distance } })}
                  />
                  <NumberField
                    label="Distance"
                    unit="mm"
                    value={entry.distance}
                    onChange={(distance) => dispatch(core, { type: 'setExplode', part: p.id, spec: { direction: entry.direction, distance } })}
                  />
                </>
              ) : entry.source === 'step' ? (
                <Text variant="muted" as="div">
                  {`From ${describeStep(draft, entry.stepIndex)}: ${formatDirection(entry.direction)}, ${formatMm(entry.distance)}`}
                </Text>
              ) : (
                <Text variant="muted" as="div">
                  Does not move
                </Text>
              )}
            </Stack>
          </div>
        );
      })}
    </Stack>
  );
}
