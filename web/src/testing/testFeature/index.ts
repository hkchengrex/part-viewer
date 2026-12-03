// The kit's test feature (contracts section 10): loaded only with `?testFeature=1`. It puts a real
// IconButton, ToggleButton and Menu in every toolbar slot, a PanelSection with a Slider, a Select and a
// NumberField in every panel slot, and a bottom bar, and records what the conformance suite checks.

import { PANEL_SLOTS, TOOLBAR_SLOTS } from '../../contract/feature';
import type { Feature } from '../../contract/feature';
import { OrderProbePanel, OrderProbeToolbar, TestBottomBar, panelComponent, toolbarComponent } from './components';
import { testFeatureRecord } from './record';

// Created as soon as the test feature is loaded, so window.__pvTestFeature.THREE is there before init.
testFeatureRecord();

const testFeature: Feature = {
  id: 'kit-test-feature',
  init(ctx) {
    const record = testFeatureRecord();
    record.inits++;
    record.initContext = { store: ctx.store, viewport: ctx.viewport };
    return () => {
      record.disposes++;
    };
  },
  toolbar: TOOLBAR_SLOTS.map((slot) => ({ slot, Component: toolbarComponent(slot) })),
  panels: PANEL_SLOTS.map((slot) => ({ slot, Component: panelComponent(slot) })),
  bottomBar: TestBottomBar,
};

export default testFeature;

/**
 * Two more features for the slot order check (`?testFeature=1&testFeatureOrder=1`): their ids sort
 * around 'kit-test-feature', their `order` values put them the other way round. In the `tools` slot
 * and the `info` panel slot the expected order is zzz (order -1), kit-test-feature (0), aaa (order 1).
 */
export const orderProbeFeatures: Feature[] = [
  {
    id: 'aaa-order-probe',
    toolbar: [{ slot: 'tools', Component: OrderProbeToolbar('aaa'), order: 1 }],
    panels: [{ slot: 'info', Component: OrderProbePanel('aaa'), order: 1 }],
  },
  {
    id: 'zzz-order-probe',
    toolbar: [{ slot: 'tools', Component: OrderProbeToolbar('zzz'), order: -1 }],
    panels: [{ slot: 'info', Component: OrderProbePanel('zzz'), order: -1 }],
  },
];

/** The test features the page asks for. */
export function testFeatures(search: string): Feature[] {
  const params = new URLSearchParams(search);
  return params.get('testFeatureOrder') === '1' ? [testFeature, ...orderProbeFeatures] : [testFeature];
}
