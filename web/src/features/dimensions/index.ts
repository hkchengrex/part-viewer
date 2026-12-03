// Size references: the mm grid and the bounding-box dimension lines (toolbar slot `display`).

import type { Feature } from '../../contract/feature';
import { attachDimensions } from './attach';
import { DimensionsButton, GridButton } from './DisplayButtons';

const dimensions: Feature = {
  id: 'dimensions',
  init: (ctx) => attachDimensions(ctx),
  toolbar: [
    { slot: 'display', Component: GridButton },
    { slot: 'display', Component: DimensionsButton },
  ],
};

export default dimensions;
