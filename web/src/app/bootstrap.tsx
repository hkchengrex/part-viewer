// Starts the app: the core store, the route controller, feature discovery, the shell, the test hook.

import { createRoot } from 'react-dom/client';
import { api } from '../contract/api';
import type { Feature } from '../contract/feature';
import { createCoreStore, createViewport } from '../core';
import '../ui';
import './app.css';
import { App } from './App';
import { discoverFeatures, wantsOnlyTestFeature, wantsTestFeature } from './features';
import { RouteController } from './router';
import { createTestHook } from './testHook';

export async function bootstrap(rootElement: HTMLElement): Promise<() => void> {
  const store = createCoreStore({ api });
  const router = new RouteController(store);
  const features: Feature[] = wantsOnlyTestFeature(window.location.search) ? [] : discoverFeatures();
  const testFeature = wantsTestFeature(window.location.search);
  if (testFeature) {
    // Loaded on demand so the test feature is not part of the normal bundle.
    const mod = await import('../testing/testFeature');
    features.push(...mod.testFeatures(window.location.search));
  }

  const root = createRoot(rootElement);
  let unmounted = false;
  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    root.unmount();
    router.dispose();
    delete window.__pv;
  };

  root.render(
    <App
      store={store}
      features={features}
      router={router}
      createViewport={createViewport}
      onViewport={(viewport) => {
        window.__pv = createTestHook(store, viewport, router.sync);
        // The route is applied once the viewport exists, so the first model loads into it.
        router.sync();
      }}
    />,
  );
  if (testFeature) window.__pvShell = { unmount };
  return unmount;
}
