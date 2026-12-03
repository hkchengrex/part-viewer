// Hash routes (contracts section 10): `#/` the empty model space, `#/m/<id>` a served model,
// `#/local` a model built in the browser. The route decides what the core store opens, and leaving a
// model closes it. When the store changes on its own (a feature opened a local model, or closed the
// model), the route follows without adding a history entry.

import type { StoreApi } from 'zustand';
import type { CoreState } from '../contract/store';

export type Route = { kind: 'home' } | { kind: 'model'; id: string } | { kind: 'local' };

/** Parses `location.hash`. Anything unknown is the start page. */
export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  if (h === '' || h === '/') return { kind: 'home' };
  if (h === '/local') return { kind: 'local' };
  const m = /^\/m\/([^/?#]+)\/?$/.exec(h);
  if (m) {
    try {
      return { kind: 'model', id: decodeURIComponent(m[1]) };
    } catch {
      return { kind: 'home' };
    }
  }
  return { kind: 'home' };
}

/** The hash of a route: `#/`, `#/m/<id>` (id URL-encoded), `#/local`. */
export function routeHash(route: Route): string {
  if (route.kind === 'model') return `#/m/${encodeURIComponent(route.id)}`;
  if (route.kind === 'local') return '#/local';
  return '#/';
}

function sameRoute(a: Route, b: Route): boolean {
  return a.kind === b.kind && (a.kind !== 'model' || a.id === (b as { id: string }).id);
}

export class RouteController {
  private current: Route = { kind: 'home' };
  private handled: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;

  constructor(private readonly store: StoreApi<CoreState>) {
    window.addEventListener('hashchange', this.sync);
    this.unsubscribe = store.subscribe((s, prev) => this.followStore(s, prev));
  }

  get route(): Route {
    return this.current;
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getSnapshot = (): Route => this.current;

  /** Applies the location's hash if it has not been applied yet. Safe to call at any time. */
  sync = (): void => {
    const hash = window.location.hash;
    if (hash === this.handled) return;
    this.handled = hash;
    const route = parseHash(hash);
    const canonical = routeHash(route);
    if (canonical !== hash && !(route.kind === 'home' && hash === '')) {
      // Unknown or untidy hash: show the canonical one without a new history entry.
      history.replaceState(history.state, '', canonical);
      this.handled = canonical;
    }
    this.setRoute(route);
    this.apply(route);
  };

  /** Goes to a route (a new history entry), or replaces the current one. */
  navigate(route: Route, opts: { replace?: boolean } = {}): void {
    const hash = routeHash(route);
    if (opts.replace) {
      history.replaceState(history.state, '', hash);
      this.sync();
    } else if (window.location.hash !== hash) {
      window.location.hash = hash;
      this.sync();
    }
  }

  dispose(): void {
    window.removeEventListener('hashchange', this.sync);
    this.unsubscribe();
    this.listeners.clear();
  }

  private setRoute(route: Route): void {
    if (sameRoute(route, this.current)) return;
    this.current = route;
    for (const l of this.listeners) l();
  }

  private apply(route: Route): void {
    const s = this.store.getState();
    if (route.kind === 'model') {
      const open = s.source === 'server' && s.model?.id === route.id && s.status === 'ready';
      if (!open) void s.openModel(route.id);
    } else if (route.kind === 'home') {
      if (s.status !== 'empty') s.closeModel();
    }
    // `#/local`: the model is opened by the feature that built it (openLocalModel); nothing to start here.
  }

  /** Keeps the hash in step when the store changes without a route change. */
  private followStore(s: CoreState, prev: CoreState): void {
    let next: Route | null = null;
    if (s.status === 'empty' && prev.status !== 'empty' && this.current.kind !== 'home') {
      next = { kind: 'home' };
    } else if (s.status === 'ready' && s.model && (s.model !== prev.model || prev.status !== 'ready')) {
      // The store may set the model while still 'loading' and reach 'ready' in a later update.
      if (s.source === 'local' && this.current.kind !== 'local') next = { kind: 'local' };
      else if (s.source === 'server' && !(this.current.kind === 'model' && this.current.id === s.model.id)) next = { kind: 'model', id: s.model.id };
    }
    if (!next) return;
    const hash = routeHash(next);
    history.replaceState(history.state, '', hash);
    this.handled = hash;
    this.setRoute(next);
  }
}
