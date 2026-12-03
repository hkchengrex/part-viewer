// The feature's own store, fed by the page's data client.

import { api } from '../../contract/api';
import { createRecentStore } from './store';

export const recentStore = createRecentStore(api);
