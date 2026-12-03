import { describe, expect, it } from 'vitest';
import { CLICK_MAX_MOVE_PX, isClick } from './pointer';

describe('isClick', () => {
  it('is a click when the pointer moved less than 4 px', () => {
    expect(CLICK_MAX_MOVE_PX).toBe(4);
    expect(isClick({ clientX: 10, clientY: 10 }, { clientX: 10, clientY: 10 })).toBe(true);
    expect(isClick({ clientX: 10, clientY: 10 }, { clientX: 12, clientY: 13 })).toBe(true);
    expect(isClick({ clientX: 10, clientY: 10 }, { clientX: 14, clientY: 10 })).toBe(false);
    expect(isClick({ clientX: 0, clientY: 0 }, { clientX: 150, clientY: 40 })).toBe(false);
  });
  it('different pointers are not a click', () => {
    expect(isClick({ clientX: 1, clientY: 1, pointerId: 1 }, { clientX: 1, clientY: 1, pointerId: 2 })).toBe(false);
  });
});
