// The model info (title, size, part count, warnings) and the parts list with show, hide, isolate, hover
// and selection (panel slots `info` and `parts`; shortcuts h and i).

import type { Feature } from '../../contract/feature';
import { InfoPanel } from './InfoPanel';
import { PartsPanel } from './PartsPanel';

const parts: Feature = {
  id: 'parts',
  panels: [
    { slot: 'info', Component: InfoPanel },
    { slot: 'parts', Component: PartsPanel },
  ],
};

export default parts;
