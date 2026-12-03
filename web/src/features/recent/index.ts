// Open recent and Close model (contracts section 10, toolbar slot `recent`).

import { api } from '../../contract/api';
import type { Feature } from '../../contract/feature';
import { attachRecent } from './attach';
import { isHomeHash, replaceWithModel } from './navigation';
import { CloseModelButton, RecentMenu } from './RecentControls';
import { recentStore } from './state';

const recent: Feature = {
  id: 'recent',
  init: ({ store }) =>
    attachRecent({ store, client: api, recent: recentStore, isHome: () => isHomeHash(), openInstead: replaceWithModel }),
  toolbar: [
    { slot: 'recent', Component: RecentMenu },
    { slot: 'recent', Component: CloseModelButton },
  ],
};

export default recent;
