import { describe, expect, it } from 'vitest';
import type { FC } from 'react';
import type { Feature } from '../contract/feature';
import { panelEntries, toolbarEntries } from './slots';

const C = (name: string): FC => Object.assign(() => null, { displayName: name });
const names = (entries: { Component: FC }[]) => entries.map((e) => (e.Component as FC & { displayName: string }).displayName);

describe('slot order', () => {
  it('sorts by order (default 0), then by feature id, keeping a feature’s own array order on ties', () => {
    const features: Feature[] = [
      { id: 'measure', toolbar: [{ slot: 'tools', Component: C('Measure'), order: 1 }] },
      { id: 'references', toolbar: [{ slot: 'tools', Component: C('References'), order: 3 }] },
      { id: 'section', toolbar: [{ slot: 'tools', Component: C('Section'), order: 2 }] },
      { id: 'zeta', toolbar: [{ slot: 'tools', Component: C('Zeta') }, { slot: 'view', Component: C('Other') }] },
      { id: 'alpha', toolbar: [{ slot: 'tools', Component: C('Alpha2'), order: -1 }, { slot: 'tools', Component: C('Alpha0') }, { slot: 'tools', Component: C('Alpha0b') }] },
    ];
    expect(names(toolbarEntries(features, 'tools'))).toEqual(['Alpha2', 'Alpha0', 'Alpha0b', 'Zeta', 'Measure', 'Section', 'References']);
    expect(names(toolbarEntries(features, 'view'))).toEqual(['Other']);
    expect(toolbarEntries(features, 'end')).toEqual([]);
  });

  it('panels follow the same rule; a non-finite order counts as 0', () => {
    const features: Feature[] = [
      { id: 'b', panels: [{ slot: 'parts', Component: C('B') }] },
      { id: 'a', panels: [{ slot: 'parts', Component: C('A'), order: Number.NaN }] },
      { id: 'c', panels: [{ slot: 'parts', Component: C('C'), order: -5 }] },
    ];
    expect(names(panelEntries(features, 'parts'))).toEqual(['C', 'A', 'B']);
  });
});
