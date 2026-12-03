import { useState } from 'react';
import type { FC } from 'react';
import { Activity, Eye, Grid3x3, Layers, Settings2, Star } from 'lucide-react';
import type { PanelSlot, ToolbarSlot } from '../../contract/feature';
import { useCore, useCoreStore, useViewport } from '../../contract/hooks';
import { IconButton, Menu, MenuItem, MenuSeparator, NumberField, PanelSection, Select, Slider, Text, ToggleButton } from '../../ui';
import { testFeatureRecord } from './record';

/** Records what the feature hooks return in this place. */
function useRecordHooks(place: string): string {
  const store = useCoreStore();
  const viewport = useViewport();
  const status = useCore((s) => s.status);
  testFeatureRecord().hooks[place] = { store, viewport, status };
  return status;
}

export function toolbarComponent(slot: ToolbarSlot): FC {
  function TestToolbar() {
    useRecordHooks(`toolbar:${slot}`);
    const [on, setOn] = useState(false);
    return (
      <>
        <IconButton icon={Star} label={`Test action (${slot})`} data-test-control={`${slot}:icon`} onClick={() => testFeatureRecord().chosen.push(`${slot}:icon`)} />
        <span data-test-control={`${slot}:toggle`} style={{ display: 'contents' }}>
          <ToggleButton icon={Grid3x3} label={`Test toggle (${slot})`} pressed={on} onPressedChange={setOn} />
        </span>
        <span data-test-control={`${slot}:menu`} style={{ display: 'contents' }}>
          <Menu label={`Test menu (${slot})`} icon={Layers}>
            <MenuItem icon={Eye} onSelect={() => testFeatureRecord().chosen.push(`${slot}:first`)}>
              First test item with a longer label
            </MenuItem>
            <MenuItem shortcut="Ctrl+Shift+z" onSelect={() => testFeatureRecord().chosen.push(`${slot}:second`)}>
              Second test item
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              description="An item with a trailing action"
              action={{ icon: Settings2, label: 'Test item action', onAction: () => testFeatureRecord().chosen.push(`${slot}:action`) }}
              onSelect={() => testFeatureRecord().chosen.push(`${slot}:third`)}
            >
              Third test item
            </MenuItem>
          </Menu>
        </span>
      </>
    );
  }
  TestToolbar.displayName = `TestToolbar(${slot})`;
  return TestToolbar;
}

const SELECT_OPTIONS = [
  { value: 'a', label: 'Option A' },
  { value: 'b', label: 'Option B' },
  { value: 'c', label: 'Option C' },
] as const;

export function panelComponent(slot: PanelSlot): FC {
  function TestPanel() {
    const status = useRecordHooks(`panel:${slot}`);
    const [value, setValue] = useState(40);
    const [choice, setChoice] = useState<'a' | 'b' | 'c'>('a');
    const [mm, setMm] = useState<number>(12.5);
    return (
      <div data-test-panel={slot}>
        <PanelSection title={`Test section (${slot})`}>
          <Text variant="muted">Core status: {status}</Text>
          <Slider label="Test slider" min={0} max={100} value={value} onChange={setValue} formatValue={(v) => `${v} %`} />
          <Select label="Test select" value={choice} options={SELECT_OPTIONS} onChange={setChoice} />
          <NumberField label="Test number" value={mm} onChange={setMm} unit="mm" />
        </PanelSection>
      </div>
    );
  }
  TestPanel.displayName = `TestPanel(${slot})`;
  return TestPanel;
}

export function TestBottomBar() {
  useRecordHooks('bottom');
  const [value, setValue] = useState(0.5);
  return (
    <div data-test-bottom-bar style={{ display: 'flex', alignItems: 'center', gap: 'var(--pv-space-3)', width: '100%' }}>
      <Activity size={18} aria-hidden="true" />
      <Text variant="strong">Test bottom bar</Text>
      <div style={{ flex: 1, maxWidth: 360 }}>
        <Slider label="Test progress" hideLabel min={0} max={1} step="any" value={value} onChange={setValue} formatValue={(v) => `${Math.round(v * 100)} %`} />
      </div>
    </div>
  );
}

/** A toolbar entry of an order probe feature (slot order check). */
export function OrderProbeToolbar(name: string): FC {
  function Probe() {
    return <IconButton icon={Star} label={`Order probe ${name}`} data-order-probe={name} />;
  }
  Probe.displayName = `OrderProbeToolbar(${name})`;
  return Probe;
}

/** A panel entry of an order probe feature (slot order check). */
export function OrderProbePanel(name: string): FC {
  function Probe() {
    return (
      <div data-order-probe={name}>
        <PanelSection title={`Order probe ${name}`} />
      </div>
    );
  }
  Probe.displayName = `OrderProbePanel(${name})`;
  return Probe;
}
