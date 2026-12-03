import type { Feature } from '../../contract/feature';
import { attachReferences } from './attach';
import { ReferencesMenu } from './components';

const feature: Feature = {
  id: 'references',
  init: (ctx) => attachReferences(ctx),
  toolbar: [{ slot: 'tools', Component: ReferencesMenu, order: 3 }],
};

export default feature;
