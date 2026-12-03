import { Ruler, Trash2 } from 'lucide-react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { formatDeg, formatMm } from '@shared/format';
import { useCore, useCoreStore } from '../../contract/hooks';
import { Button, IconButton, List, ListItem, Notice, PanelSection, Select, Stack, Text, ToggleButton, useShortcut } from '../../ui';
import { MODE_LABELS, MODE_POINTS, measureStore } from './store';
import type { MeasureMode, Measurement } from './store';

const MODE_OPTIONS = (Object.keys(MODE_LABELS) as MeasureMode[]).map((value) => ({ value, label: MODE_LABELS[value] }));

const HINTS: Record<MeasureMode, string> = {
  distance: 'Click two points.',
  perpendicular: 'Click a point on a face, then a point to measure from that face.',
  diameter: 'Click three points on a rim.',
  angle: 'Click three points; the angle is measured at the second.',
};

export function MeasureButton() {
  const store = useCoreStore();
  const active = useCore((s) => s.tool === 'measure');
  const ready = useCore((s) => s.status === 'ready');
  const toggle = () => {
    const s = store.getState();
    s.setTool(s.tool === 'measure' ? null : 'measure');
  };
  useShortcut('m', toggle, { when: () => store.getState().status === 'ready' });
  return <ToggleButton icon={Ruler} label="Measure" shortcut="m" pressed={active} onPressedChange={toggle} disabled={!ready} />;
}

/** The value of a measurement as the panel shows it (two decimals). */
export function measurementValue(m: Measurement): string {
  return m.mode === 'angle' ? formatDeg(m.value) : formatMm(m.value, 2);
}

function measurementDetail(m: Measurement): string {
  switch (m.mode) {
    case 'distance': {
      const [x, y, z] = m.components;
      return `Distance. X ${formatMm(x, 2)}, Y ${formatMm(y, 2)}, Z ${formatMm(z, 2)}`;
    }
    case 'perpendicular':
      return 'Perpendicular distance from the first face';
    case 'diameter':
      return `Diameter. Radius ${formatMm(m.value / 2, 2)}`;
    case 'angle':
      return 'Angle at the second point';
  }
}

export function MeasurePanel() {
  const active = useCore((s) => s.tool === 'measure');
  const { mode, pending, measurements, notice } = useStore(
    measureStore,
    useShallow((s) => ({ mode: s.mode, pending: s.pending.length, measurements: s.measurements, notice: s.notice })),
  );
  if (!active && measurements.length === 0 && !notice) return null;
  const m = measureStore.getState();
  return (
    <PanelSection
      title="Measurements"
      actions={
        measurements.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => m.clearAll()}>
            Clear all
          </Button>
        ) : undefined
      }
    >
      <Stack gap={2}>
        {notice && (
          <Notice kind="info" onDismiss={() => m.setNotice(null)}>
            {notice}
          </Notice>
        )}
        {active && (
          <>
            <Select label="Mode" value={mode} options={MODE_OPTIONS} onChange={(v) => m.setMode(v)} />
            <Text variant="muted">
              {HINTS[mode]}
              {pending > 0 ? ` Point ${pending + 1} of ${MODE_POINTS[mode]}.` : ''}
            </Text>
          </>
        )}
        {measurements.length > 0 && (
          <List label="Measurements">
            {measurements.map((x) => (
              <ListItem
                key={x.id}
                detail={measurementDetail(x)}
                trailing={<IconButton icon={Trash2} label="Delete measurement" size="sm" onClick={() => m.remove(x.id)} />}
              >
                {measurementValue(x)}
              </ListItem>
            ))}
          </List>
        )}
      </Stack>
    </PanelSection>
  );
}
