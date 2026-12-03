// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createTestStore, renderWithFeatureContext } from '../../testing';
import { MeasureButton, MeasurePanel } from './components';
import { measureStore } from './store';

describe('measure components', () => {
  it('the button toggles the tool', async () => {
    const r = renderWithFeatureContext(<MeasureButton />);
    const button = r.container.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Measure');
    await r.act(() => button.click());
    expect(r.store.getState().tool).toBe('measure');
    await r.act(() => button.click());
    expect(r.store.getState().tool).toBeNull();
    r.unmount();
  });

  it('the button is disabled with no model', () => {
    const r = renderWithFeatureContext(<MeasureButton />, { store: createTestStore({ fixture: null }) });
    expect(r.container.querySelector('button')!.disabled).toBe(true);
    r.unmount();
  });

  it('the panel lists measurements with two decimals and deletes them', async () => {
    const r = renderWithFeatureContext(<MeasurePanel />);
    expect(r.container.textContent).toBe('');
    await r.act(() => {
      const m = measureStore.getState();
      m.addPoint({ point: [0, 0, 0], normal: [0, 0, 1] });
      m.addPoint({ point: [24.264, 0, 0], normal: [0, 0, 1] });
    });
    expect(r.container.querySelector('.pv-list-item-label')!.textContent).toBe('24.26 mm');
    expect(r.container.textContent).toContain('X 24.26 mm, Y 0 mm, Z 0 mm');
    await r.act(() => (r.container.querySelector('button[aria-label="Delete measurement"]') as HTMLButtonElement).click());
    expect(measureStore.getState().measurements).toHaveLength(0);
    expect(r.container.textContent).toBe('');
    r.unmount();
  });
});
