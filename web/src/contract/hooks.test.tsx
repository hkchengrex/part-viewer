import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { FeatureContext, useCore, useCoreStore, useViewport } from './hooks';
import type { CoreState } from './store';
import type { Viewport } from './viewport';

const store = createStore<CoreState>(() => ({ status: 'empty', model: null }) as unknown as CoreState);
const viewport = { requestRender() {} } as unknown as Viewport;

function render(component: () => string, withProvider: boolean): string {
  const Comp = () => createElement('span', null, component());
  const el = createElement(Comp);
  return renderToString(withProvider ? createElement(FeatureContext.Provider, { value: { store, viewport } }, el) : el);
}

describe('feature hooks', () => {
  it('read the store and the viewport from the FeatureContext provider', () => {
    expect(render(() => useCore((s) => s.status), true)).toBe('<span>empty</span>');
    expect(render(() => String(useCoreStore() === store), true)).toBe('<span>true</span>');
    expect(render(() => String(useViewport() === viewport), true)).toBe('<span>true</span>');
  });

  it('throw a clear error outside the provider', () => {
    expect(() => render(() => useCore((s) => s.status), false)).toThrow(/useCore\(\) was called outside the FeatureContext provider/);
    expect(() => render(() => String(useViewport()), false)).toThrow(/useViewport\(\)/);
    expect(() => render(() => String(useCoreStore()), false)).toThrow(/useCoreStore\(\)/);
  });
});
