import { FlipHorizontal2, SquareSplitHorizontal } from 'lucide-react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { formatMm } from '@shared/format';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, NumberField, PanelSection, Select, Slider, Stack, ToggleButton, useShortcut } from '../../ui';
import { sectionStore } from './store';
import type { SectionAxis } from './store';

const AXES: { value: SectionAxis; label: string }[] = [
  { value: 'x', label: 'X' },
  { value: 'y', label: 'Y' },
  { value: 'z', label: 'Z' },
];

export function SectionButton() {
  const store = useCoreStore();
  const ready = useCore((s) => s.status === 'ready');
  const enabled = useStore(sectionStore, (s) => s.enabled);
  const toggle = () => sectionStore.getState().setEnabled(!sectionStore.getState().enabled);
  useShortcut('x', toggle, { when: () => store.getState().status === 'ready' });
  return <ToggleButton icon={SquareSplitHorizontal} label="Section" shortcut="x" pressed={enabled} onPressedChange={toggle} disabled={!ready} />;
}

export function SectionPanel() {
  const { enabled, axis, position, range } = useStore(
    sectionStore,
    useShallow((s) => ({ enabled: s.enabled, axis: s.axis, position: s.position, range: s.range })),
  );
  if (!enabled) return null;
  const s = sectionStore.getState();
  const min = range?.min ?? 0;
  const max = range?.max ?? 0;
  return (
    <PanelSection title="Section">
      <Stack gap={2}>
        <Select label="Axis" value={axis} options={AXES} onChange={(v) => s.setAxis(v)} />
        <Slider
          label="Position"
          value={position}
          min={min}
          max={max}
          step="any"
          formatValue={(v) => formatMm(v)}
          disabled={!range}
          onChange={(v) => s.setPosition(v)}
        />
        <NumberField label="Position in mm" value={position} min={min} max={max} step={1} decimals={1} unit="mm" disabled={!range} onChange={(v) => s.setPosition(v)} />
        <Button icon={FlipHorizontal2} onClick={() => s.flip()}>
          Flip
        </Button>
      </Stack>
    </PanelSection>
  );
}
