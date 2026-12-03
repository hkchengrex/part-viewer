// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Model } from '@shared/types';
import { createTestStore, fixtureModel, renderWithFeatureContext } from '../../testing';
import { matchesFilter } from './filter';
import { InfoPanel } from './InfoPanel';
import { PartsPanel } from './PartsPanel';

const rowOf = (c: HTMLElement, id: string) => c.querySelector(`[data-part-row="${id}"]`)!.closest('[role="listitem"]') as HTMLElement;
const button = (c: HTMLElement, name: string) => c.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;

describe('parts panel', () => {
  it('lists parts with reference and hidden tags; hide, show and isolate go to the store', async () => {
    const r = renderWithFeatureContext(<PartsPanel />, { store: createTestStore({ fixture: 'fixture-extras' }) });
    expect(r.container.textContent).toContain('Parts (4)');
    expect(rowOf(r.container, 'Pad').textContent).toContain('reference');
    expect(rowOf(r.container, 'Coupon').textContent).toContain('hidden');
    expect(rowOf(r.container, 'Coupon').className).toContain('muted');
    await r.act(() => button(r.container, 'Show Coupon').click());
    expect(r.store.getState().hidden.has('Coupon')).toBe(false);
    await r.act(() => button(r.container, 'Hide Body').click());
    expect(r.store.getState().hidden.has('Body')).toBe(true);
    await r.act(() => button(r.container, 'Isolate Peg').click());
    expect(r.store.getState().isolated).toBe('Peg');
    await r.act(() => button(r.container, 'Show all').click());
    expect(r.store.getState().isolated).toBeNull();
    expect(r.store.getState().hidden.size).toBe(0);
    r.unmount();
  });

  it('clicking a row selects it and shows its size and triangles; hovering a row sets hovered', async () => {
    const r = renderWithFeatureContext(<PartsPanel />);
    const lid = rowOf(r.container, 'Lid');
    await r.act(() => (lid.querySelector('button.pv-list-item-main') as HTMLButtonElement).click());
    expect(r.store.getState().selected).toBe('Lid');
    expect(rowOf(r.container, 'Lid').textContent).toContain('40 x 30 x 5 mm');
    expect(rowOf(r.container, 'Lid').textContent).toMatch(/\d+ triangles/);
    await r.act(() => {
      rowOf(r.container, 'Base').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(r.store.getState().hovered).toBe('Base');
    await r.act(() => r.store.getState().setHovered('Lid'));
    expect(rowOf(r.container, 'Lid').className).toContain('highlighted');
    r.unmount();
  });

  it('h hides and i isolates the selected part', async () => {
    const r = renderWithFeatureContext(<PartsPanel />, { store: createTestStore({ state: { selected: 'Lid' } }) });
    await r.act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
    });
    expect(r.store.getState().isolated).toBe('Lid');
    await r.act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(r.store.getState().hidden.has('Lid')).toBe(true);
    r.unmount();
  });

  it('more than 30 parts: a filter appears and narrows the list', async () => {
    const base = fixtureModel('fixture-two-boxes');
    const parts = Array.from({ length: 35 }, (_, i) => ({ ...base.parts[0], id: `P${i}`, label: i === 7 ? 'Special gear' : `Part ${i}` }));
    const model: Model = { ...base, id: 'many', parts, assembly: null };
    const r = renderWithFeatureContext(<PartsPanel />, { store: createTestStore({ model }) });
    expect(r.container.querySelectorAll('[data-part-row]').length).toBe(35);
    const input = r.container.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(r.container.querySelector('.pv-parts-scroll')).not.toBeNull();
    expect(matchesFilter('Special gear', 'P7', 'GEAR')).toBe(true);
    expect(matchesFilter('Part 1', 'P1', 'gear')).toBe(false);
    r.unmount();
  });
});

describe('info panel', () => {
  it('shows the title, the visible size, the part count and non-assembly warnings', async () => {
    const model = { ...fixtureModel('fixture-two-boxes'), warnings: ['Skipped Sketch001: no faces.', 'assembly: unknown part Foo'] };
    const r = renderWithFeatureContext(<InfoPanel />, { store: createTestStore({ model }) });
    expect(r.container.textContent).toContain('fixture two boxes');
    expect(r.container.querySelector('[data-info="size"]')!.textContent).toBe('40 x 30 x 15 mm');
    expect(r.container.textContent).toContain('2 parts');
    expect(r.container.textContent).toContain('Skipped Sketch001');
    expect(r.container.textContent).not.toContain('unknown part Foo');
    await r.act(() => r.store.getState().setHidden('Lid', true));
    expect(r.container.querySelector('[data-info="size"]')!.textContent).toBe('40 x 30 x 10 mm');
    r.unmount();
  });
});
