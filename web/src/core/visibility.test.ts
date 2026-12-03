import { describe, expect, it } from 'vitest';
import { isPartDrawn } from './visibility';

const visible = { matrix: [], visible: true };
const invisible = { matrix: [], visible: false };

describe('isPartDrawn', () => {
  it('needs resolver visibility, not hidden, and the isolation to name it when set', () => {
    const none = new Set<string>();
    expect(isPartDrawn('A', visible, none, null)).toBe(true);
    expect(isPartDrawn('A', undefined, none, null)).toBe(true);
    expect(isPartDrawn('A', invisible, none, null)).toBe(false);
    expect(isPartDrawn('A', visible, new Set(['A']), null)).toBe(false);
    expect(isPartDrawn('A', visible, none, 'A')).toBe(true);
    expect(isPartDrawn('A', visible, none, 'B')).toBe(false);
    // Isolating a hidden part shows it; a part the resolver hides (a later step) stays hidden.
    expect(isPartDrawn('A', visible, new Set(['A']), 'A')).toBe(true);
    expect(isPartDrawn('B', visible, none, 'A')).toBe(false);
    expect(isPartDrawn('A', invisible, none, 'A')).toBe(false);
  });
});
