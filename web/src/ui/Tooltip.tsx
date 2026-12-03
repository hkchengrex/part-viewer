import { cloneElement, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, MouseEvent, ReactElement, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { cx, placePopup, useAnyLayerOpen, usePvId } from './internal';

export interface TooltipProps {
  /** The tooltip text. */
  content: ReactNode;
  /** A keyboard shortcut shown after the text, written as in contracts section 10 (for example `f` or `Ctrl+z`). */
  shortcut?: string;
  /** Preferred side; the tooltip flips when there is no room. Default `bottom`. */
  placement?: 'bottom' | 'top' | 'left' | 'right';
  /** One element that accepts ref, mouse and focus handlers (a button, an input). */
  children: ReactElement;
  /** Suppresses the tooltip (for example while the trigger's menu is open). */
  disabled?: boolean;
}

const SHOW_DELAY_MS = 350;

/** Shows how a shortcut key string reads on screen: `f` as `F`, `Ctrl+Shift+z` as `Ctrl+Shift+Z`. */
export function formatShortcut(key: string): string {
  const parts = key.split('+');
  const last = parts[parts.length - 1] || '+';
  const shown = last.length === 1 ? last.toUpperCase() : last === 'Escape' ? 'Esc' : last.replace(/^Arrow/, '');
  return [...parts.slice(0, -1), shown].join('+');
}

type TriggerProps = {
  ref?: Ref<HTMLElement>;
  onMouseEnter?: (e: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  onMouseDown?: (e: MouseEvent<HTMLElement>) => void;
  'aria-describedby'?: string;
};

function assignRef<T>(ref: Ref<T> | undefined, value: T): void {
  if (typeof ref === 'function') ref(value);
  else if (ref && typeof ref === 'object') (ref as { current: T }).current = value;
}

/**
 * A text hint for a control without a visible label. Appears after a short hover delay, at once on
 * keyboard focus, hides on Escape, pointer leave, blur or press. Rendered in a portal so it is never
 * clipped by the toolbar or the panel.
 */
export function Tooltip({ content, shortcut, placement = 'bottom', children, disabled = false }: TooltipProps) {
  const id = usePvId('pv-tooltip');
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const layerOpen = useAnyLayerOpen();
  const show = open && !disabled && content !== null && content !== undefined && content !== '';

  const clear = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const hide = useCallback(() => {
    clear();
    setOpen(false);
    setPos(null);
  }, []);

  useEffect(() => clear, []);
  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);
  // A menu or dialog opening on top hides a tooltip that was showing.
  useEffect(() => {
    if (layerOpen && !triggerRef.current?.closest('[data-pv-layer]')) hide();
  }, [layerOpen, hide]);

  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    const onScroll = () => hide();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [show, hide]);

  useLayoutEffect(() => {
    if (!show || !triggerRef.current || !tipRef.current) return;
    const anchor = triggerRef.current.getBoundingClientRect();
    const tip = tipRef.current.getBoundingClientRect();
    const p = placePopup(anchor, { width: tip.width, height: tip.height }, { placement, align: 'center', gap: 6 });
    setPos((prev) => (prev && prev.left === p.left && prev.top === p.top ? prev : { left: p.left, top: p.top }));
  }, [show, placement, content, shortcut]);

  if (!isValidElement(children)) return children;
  const child = children as ReactElement<TriggerProps>;
  const childProps = child.props;

  const trigger = cloneElement(child, {
    ref: (el: HTMLElement | null) => {
      triggerRef.current = el;
      assignRef((child as unknown as { ref?: Ref<HTMLElement> }).ref, el);
    },
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(e);
      clear();
      timer.current = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
    },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(e);
      let keyboard = true;
      try {
        keyboard = e.currentTarget.matches(':focus-visible');
      } catch {
        // Older engines without :focus-visible: show on every focus.
      }
      if (keyboard) {
        clear();
        setOpen(true);
      }
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(e);
      hide();
    },
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      childProps.onMouseDown?.(e);
      hide();
    },
    'aria-describedby': show ? cx(childProps['aria-describedby'], id) : childProps['aria-describedby'],
  });

  return (
    <>
      {trigger}
      {show &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className="pv-tooltip"
            style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
          >
            <span>{content}</span>
            {shortcut && <kbd className="pv-kbd pv-tooltip-kbd">{formatShortcut(shortcut)}</kbd>}
          </div>,
          document.body,
        )}
    </>
  );
}
