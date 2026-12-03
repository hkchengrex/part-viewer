import type { Feature } from '../../contract/feature';
import { attachMeasure } from './attach';
import { MeasureButton, MeasurePanel } from './components';

const feature: Feature = {
  id: 'measure',
  init: (ctx) => attachMeasure(ctx),
  toolbar: [{ slot: 'tools', Component: MeasureButton, order: 1 }],
  panels: [{ slot: 'measurements', Component: MeasurePanel, order: 1 }],
};

export default feature;
