// Small helpers shared by the primitives. Not exported from the UI kit.

import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';

/** Joins class names, skipping falsy entries. */
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

/** A stable id for aria attributes. */
export function usePvId(prefix: string): string {
  return `${prefix}-${useId().replace(/:/g, '')}`;
}

// --- Open layers (Dialog, Menu) -------------------------------------------------------------
// useShortcut does not fire while a layer is open (contracts section 10). Layers register here.

let openLayers = 0;
const layerListeners = new Set<() => void>();

function notifyLayers(): void {
  for (const l of layerListeners) l();
}

/** True while a Dialog or Menu is open. */
export function isLayerOpen(): boolean {
  return openLayers > 0;
}

/** Marks a layer as open while `active` is true. */
export function useLayer(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    openLayers++;
    notifyLayers();
    return () => {
      openLayers--;
      notifyLayers();
    };
  }, [active]);
}

/** Re-renders when the number of open layers changes; returns whether any is open. */
export function useAnyLayerOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      layerListeners.add(cb);
      return () => layerListeners.delete(cb);
    },
    () => openLayers > 0,
    () => false,
  );
}

// --- Focus handling ------------------------------------------------------------------------

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable]:not([contenteditable="false"])';

/** Focusable descendants in document order, skipping hidden ones. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true' && el.tabIndex >= 0,
  );
}

/**
 * Keeps Tab and Shift+Tab inside `ref` while `active`, and returns focus to the element that had it
 * before when `active` ends.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean): void {
  const restoreTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    restoreTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const root = ref.current;
      if (!root) return;
      const items = focusableIn(root);
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (e.shiftKey && (current === first || !root.contains(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (current === last || !root.contains(current))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const target = restoreTo.current;
      restoreTo.current = null;
      // Return focus only when it is still inside the closing layer (or lost to the body).
      if (target && target.isConnected) {
        const active = document.activeElement;
        if (!active || active === document.body || ref.current?.contains(active) || !active.isConnected) target.focus();
      }
    };
  }, [active, ref]);
}

/** Clamps a popup of size w x h near an anchor rectangle so it stays inside the window. */
export function placePopup(
  anchor: DOMRect,
  size: { width: number; height: number },
  opts: { placement: 'bottom' | 'top' | 'left' | 'right'; align: 'start' | 'center' | 'end'; gap: number; margin?: number },
): { left: number; top: number; placement: 'bottom' | 'top' | 'left' | 'right' } {
  const margin = opts.margin ?? 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let placement = opts.placement;
  if (placement === 'bottom' && anchor.bottom + opts.gap + size.height > vh - margin && anchor.top - opts.gap - size.height >= margin) placement = 'top';
  else if (placement === 'top' && anchor.top - opts.gap - size.height < margin && anchor.bottom + opts.gap + size.height <= vh - margin) placement = 'bottom';
  else if (placement === 'right' && anchor.right + opts.gap + size.width > vw - margin) placement = 'left';
  else if (placement === 'left' && anchor.left - opts.gap - size.width < margin) placement = 'right';

  let left: number;
  let top: number;
  if (placement === 'bottom' || placement === 'top') {
    top = placement === 'bottom' ? anchor.bottom + opts.gap : anchor.top - opts.gap - size.height;
    if (opts.align === 'start') left = anchor.left;
    else if (opts.align === 'end') left = anchor.right - size.width;
    else left = anchor.left + anchor.width / 2 - size.width / 2;
  } else {
    left = placement === 'right' ? anchor.right + opts.gap : anchor.left - opts.gap - size.width;
    top = anchor.top + anchor.height / 2 - size.height / 2;
  }
  left = Math.max(margin, Math.min(left, vw - margin - size.width));
  top = Math.max(margin, Math.min(top, vh - margin - size.height));
  return { left: Math.round(left), top: Math.round(top), placement };
}
