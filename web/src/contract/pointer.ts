// The click rule of contracts section 10. Orbit, pan and zoom stay with the core even while a tool is
// held, so a tool (and the core's own click selection) treats a press as a click only when the pointer
// moved less than CLICK_MAX_MOVE_PX between down and up: an orbit drag never picks a point.

/** A press is a click when the pointer moved less than this many CSS pixels between down and up. */
export const CLICK_MAX_MOVE_PX = 4;

type PointerPosition = Pick<PointerEvent, 'clientX' | 'clientY'>;

/** True when `up` ends a click that started with `down` (same pointer, moved less than 4 px). */
export function isClick(down: PointerPosition & Partial<Pick<PointerEvent, 'pointerId'>>, up: PointerPosition & Partial<Pick<PointerEvent, 'pointerId'>>): boolean {
  if (down.pointerId !== undefined && up.pointerId !== undefined && down.pointerId !== up.pointerId) return false;
  return Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) < CLICK_MAX_MOVE_PX;
}
