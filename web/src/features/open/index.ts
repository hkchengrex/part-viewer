// Opening files (agent E): drop or pick files; mesh sets open in the browser, CAD sets are uploaded,
// an assembly file alone is applied to the open model. Import settings and Save model for a local model.

import type { Feature } from '../../contract/feature';
import { api } from '../../contract/api';
import { ImportSettingsButton, OpenFilesButton, SaveModelButton } from './components';
import { isBusy, openFiles, TITLE_REFUSED } from './controller';
import { attachDropTarget } from './dropTarget';
import { openStore } from './state';

const feature: Feature = {
  id: 'open',
  init({ store }) {
    const deps = { store, api, open: openStore };
    const detach = attachDropTarget(window, {
      onDragging: (dragging) => {
        if (openStore.getState().dragging !== dragging && !(dragging && isBusy(openStore))) openStore.setState({ dragging });
      },
      onFiles: (files) => void openFiles(files, deps),
      onError: (message) => openStore.setState({ dialog: { kind: 'refuse', title: TITLE_REFUSED, message, details: [], ignored: [] } }),
    });
    // Forget the kept mesh files once another model replaces the local one.
    const unsubscribe = store.subscribe((s) => {
      const session = openStore.getState().session;
      if (!session) return;
      const replaced = s.status === 'empty' || (s.status === 'ready' && s.model?.id !== session.model.id);
      if (replaced) openStore.setState({ session: null });
    });
    return () => {
      detach();
      unsubscribe();
      openStore.setState({ dialog: null, dragging: false, notice: null, session: null });
    };
  },
  toolbar: [
    { slot: 'open', Component: OpenFilesButton },
    { slot: 'end', Component: ImportSettingsButton },
    { slot: 'end', Component: SaveModelButton },
  ],
};

export default feature;
