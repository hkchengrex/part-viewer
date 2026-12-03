import type { Feature } from '../../contract/feature';
import { attachViews } from './attach';
import { FitButton, ProjectionToggle, ViewsMenu } from './components';

const feature: Feature = {
  id: 'views',
  init: (ctx) => attachViews(ctx),
  toolbar: [
    { slot: 'view', Component: FitButton },
    { slot: 'view', Component: ViewsMenu },
    { slot: 'view', Component: ProjectionToggle },
  ],
};

export default feature;
