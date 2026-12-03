// Entry point: starts the app shell (web/src/app/).

import { bootstrap } from './app/bootstrap';

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root element.');
void bootstrap(root);
