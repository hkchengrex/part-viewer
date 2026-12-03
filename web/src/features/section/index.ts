import type { Feature } from '../../contract/feature';
import { attachSection } from './attach';
import { SectionButton, SectionPanel } from './components';

const feature: Feature = {
  id: 'section',
  init: (ctx) => attachSection(ctx),
  toolbar: [{ slot: 'tools', Component: SectionButton, order: 2 }],
  panels: [{ slot: 'measurements', Component: SectionPanel, order: 2 }],
};

export default feature;
