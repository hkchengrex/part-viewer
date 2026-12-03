// The app shell (contracts section 10), final kit code: layout, slot rendering, status displays, the
// Escape shortcut. It knows slots, not features.

import { Fragment, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FC } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { Box, FileUp, RotateCcw, X } from 'lucide-react';
import { api } from '../contract/api';
import { PANEL_SLOTS, TOOLBAR_SLOTS } from '../contract/feature';
import type { Feature, PanelSlot, ToolbarSlot } from '../contract/feature';
import { FeatureContext } from '../contract/hooks';
import type { CoreState } from '../contract/store';
import type { ViewportHandle } from '../contract/core';
import { Button, EmptyState, Notice, Progress, useShortcut } from '../ui';
import { FeatureBoundary } from './FeatureBoundary';
import { panelEntries, toolbarEntries } from './slots';
import type { RouteController } from './router';

export interface AppProps {
  store: StoreApi<CoreState>;
  features: readonly Feature[];
  router: RouteController;
  createViewport(container: HTMLElement, store: StoreApi<CoreState>): ViewportHandle;
  /** Called once the viewport exists (the test hook is installed here). */
  onViewport?(viewport: ViewportHandle): void;
}

export function App({ store, features, router, createViewport, onViewport }: AppProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<ViewportHandle | null>(null);

  // The viewport and the features' init run once, after the layout exists; disposers run on unmount.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const vp = createViewport(host, store);
    const disposers: (() => void)[] = [];
    for (const f of features) {
      if (!f.init) continue;
      try {
        const dispose = f.init({ viewport: vp, store });
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (e) {
        console.error(`Feature "${f.id}" failed to initialise:`, e);
      }
    }
    setViewport(vp);
    onViewport?.(vp);
    return () => {
      for (const d of disposers.reverse()) {
        try {
          d();
        } catch (e) {
          console.error('A feature disposer failed:', e);
        }
      }
      vp.dispose();
    };
    // Created once for the life of the shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modelOpen = useStore(store, (s) => s.model !== null);
  const ready = viewport !== null;
  // The tree keeps the same shape before and after the viewport exists, so the host element (which
  // holds the viewport's canvas) is never re-created.
  return (
    <FeatureContext.Provider value={viewport ? { store, viewport } : null}>
      <div className="pv-app">
        <Toolbar features={ready ? features : NO_FEATURES} />
        <div className="pv-body">
          {ready && modelOpen && <Panel features={features} />}
          <main className="pv-stage">
            <div className="pv-viewport-area">
              <div className="pv-viewport-host" ref={hostRef} />
              {ready && <StatusOverlay store={store} router={router} />}
            </div>
            {ready && modelOpen && <BottomBar features={features} />}
          </main>
        </div>
        {ready && <ShellShortcuts store={store} />}
      </div>
    </FeatureContext.Provider>
  );
}

const NO_FEATURES: readonly Feature[] = [];

function Toolbar({ features }: { features: readonly Feature[] }) {
  return (
    <header className="pv-toolbar" aria-label="Toolbar">
      <div className="pv-brand" aria-label="Part viewer">
        <Box size={20} strokeWidth={1.75} aria-hidden="true" />
        <span className="pv-brand-name">Part viewer</span>
      </div>
      {TOOLBAR_SLOTS.map((slot) => (
        <div key={slot} className={`pv-toolbar-slot pv-toolbar-slot--${slot}`} data-toolbar-slot={slot}>
          {toolbarEntries(features, slot).map(({ featureId, Component }, i) => (
            <FeatureBoundary key={`${featureId}-${i}`} featureId={featureId} place="toolbar">
              <Component />
            </FeatureBoundary>
          ))}
        </div>
      ))}
    </header>
  );
}

function Panel({ features }: { features: readonly Feature[] }) {
  return (
    <aside className="pv-panel" aria-label="Model panel" data-panel>
      {PANEL_SLOTS.map((slot) => (
        <div key={slot} className="pv-panel-slot" data-panel-slot={slot}>
          {panelEntries(features, slot).map(({ featureId, Component }, i) => (
            <FeatureBoundary key={`${featureId}-${i}`} featureId={featureId} place="panel">
              <Component />
            </FeatureBoundary>
          ))}
        </div>
      ))}
    </aside>
  );
}

function BottomBar({ features }: { features: readonly Feature[] }) {
  const bars = features.filter((f) => f.bottomBar);
  if (bars.length === 0) return null;
  // No wrapper elements: when every bar renders nothing the container is :empty and takes no space.
  return (
    <div className="pv-bottombar" data-bottom-bar>
      {bars.map((f) => {
        const Bar = f.bottomBar!;
        return (
          <Fragment key={f.id}>
            <FeatureBoundary featureId={f.id} place="bottom bar">
              <Bar />
            </FeatureBoundary>
          </Fragment>
        );
      })}
    </div>
  );
}

function StatusOverlay({ store, router }: { store: StoreApi<CoreState>; router: RouteController }) {
  const status = useStore(store, (s) => s.status);
  const error = useStore(store, (s) => s.error);
  const route = useSyncExternalStore(router.subscribe, router.getSnapshot);

  if (status === 'loading') {
    return (
      <div className="pv-status" data-status="loading">
        <div className="pv-status-card pv-status-card--quiet">
          <Progress label="Loading model" />
        </div>
      </div>
    );
  }
  if (status === 'exporting') {
    return (
      <div className="pv-status" data-status="exporting">
        <div className="pv-status-card">
          <Progress label="Exporting model" detail="The CAD file is being converted for viewing. Large models can take a minute." />
        </div>
      </div>
    );
  }
  if (status === 'error') {
    const retry = () => {
      if (route.kind === 'model') void store.getState().openModel(route.id);
      else void store.getState().reloadModel();
    };
    return (
      <div className="pv-status" data-status="error">
        <div className="pv-status-card pv-status-card--interactive">
          <Notice kind="error" title="The model could not be opened">
            {error ?? 'Something went wrong while opening the model.'}
          </Notice>
          <div className="pv-status-actions">
            <Button icon={X} onClick={() => router.navigate({ kind: 'home' })}>
              Close
            </Button>
            <Button variant="primary" icon={RotateCcw} onClick={retry}>
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (status === 'empty') {
    return (
      <div className="pv-status pv-status--hint" data-status="empty">
        {route.kind === 'local' ? (
          <EmptyState icon={FileUp} title="No model from this browser is open">
            A model built from dropped mesh files lives only in this page. Drop the files again to open it.
          </EmptyState>
        ) : (
          <EmptyState icon={FileUp} title="Drop model files here">
            {api.canWrite
              ? 'A CAD file (FCStd, STEP) or mesh files (STL, OBJ, GLB), each optionally with an assembly file.'
              : 'Mesh files (STL, OBJ, GLB), optionally with an assembly file.'}
          </EmptyState>
        )}
      </div>
    );
  }
  return null;
}

function ShellShortcuts({ store }: { store: StoreApi<CoreState> }) {
  // Contracts section 10: Escape releases the current tool, else clears isolation, else clears selection.
  useShortcut('Escape', () => {
    const s = store.getState();
    if (s.tool !== null) s.setTool(null);
    else if (s.isolated !== null) s.setIsolated(null);
    else if (s.selected !== null) s.setSelected(null);
  });
  return null;
}
