// Assembly authoring (agent G): declare reference and hidden parts, placements, states, steps and
// explode offsets in the viewer, then save or download the assembly file. Manual only: nothing is
// inferred from geometry.

import type { Feature } from '../../contract/feature';
import { attachAuthoring } from './attach';
import { AuthoringPanel, EditAssemblyButton } from './components';

const feature: Feature = {
  id: 'authoring',
  init: (ctx) => attachAuthoring(ctx),
  toolbar: [{ slot: 'assembly', Component: EditAssemblyButton }],
  panels: [{ slot: 'authoring', Component: AuthoringPanel }],
};

export default feature;
