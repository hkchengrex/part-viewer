// Assembly playback (agent D): explode slider, step player and named states in the bottom bar, the
// step list in the `steps` panel slot, and the approach lines and highlight of the active step.

import type { Feature } from '../../contract/feature';
import { AssemblyBar, StepsPanel } from './components';
import { controllerFor, releaseController } from './controller';
import { attachApproachOverlay } from './overlay';

const assembly: Feature = {
  id: 'assembly',
  init(ctx) {
    controllerFor(ctx.store, ctx.viewport);
    const detachOverlay = attachApproachOverlay(ctx);
    return () => {
      detachOverlay();
      releaseController(ctx.store);
    };
  },
  panels: [{ slot: 'steps', Component: StepsPanel }],
  bottomBar: AssemblyBar,
};

export default assembly;
