import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ICON_SIZE, ICON_STROKE } from './Button';
import { cx, focusableIn, placePopup, useFocusTrap, useLayer, usePvId } from './internal';
import { Tooltip, formatShortcut } from './Tooltip';

interface MenuContextValue {
  close(): void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

export interface MenuProps {
  /** Accessible name of the menu and its trigger; the tooltip of an icon trigger; the text of a text trigger. */
  label: string;
  /** Icon trigger (toolbar). Without an icon the trigger is a text button with a chevron. */
  icon?: LucideIcon;
  /** With an icon: show the label text next to it as well. */
  showLabel?: boolean;
  /** Shortcut shown in the trigger's tooltip. */
  shortcut?: string;
  disabled?: boolean;
  /** Menu content: MenuItem, MenuSeparator, MenuLabel, or other controls (for example a TextField filter). A function receives `close`. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Called when the menu opens or closes (for example to refresh a list on open). */
  onOpenChange?(open: boolean): void;
  /** Horizontal alignment of the popup with the trigger. Default `start`. */
  align?: 'start' | 'end';
  /** Minimum popup width in px. Default 200. */
  minWidth?: number;
  /** Extra class on the trigger. */
  triggerClassName?: string;
}

/**
 * A button that opens a list of actions. The popup is rendered in a portal, kept inside the window,
 * traps focus, closes on Escape (returning focus to the trigger), on a click outside, and after an
 * item is chosen. Arrow keys move between items; Left and Right reach an item's trailing action.
 * While it is open, `useShortcut` shortcuts do not fire.
 */
export function Menu({
  label,
  icon: Icon,
  showLabel = false,
  shortcut,
  disabled,
  children,
  onOpenChange,
  align = 'start',
  minWidth = 200,
  triggerClassName,
}: MenuProps) {
  const [open, setOpenState] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const menuId = usePvId('pv-menu');
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const openRef = useRef(false);
  const setOpen = useCallback((next: boolean) => {
    if (openRef.current === next) return;
    openRef.current = next;
    setOpenState(next);
    onOpenChangeRef.current?.(next);
  }, []);
  const close = useCallback(() => setOpen(false), [setOpen]);

  useLayer(open);
  useFocusTrap(popupRef, open);

  // Position: below the trigger, inside the window, scrolling when taller than the window.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const trigger = triggerRef.current;
      const popup = popupRef.current;
      if (!trigger || !popup) return;
      const anchor = trigger.getBoundingClientRect();
      const margin = 8;
      const maxHeight = Math.max(120, window.innerHeight - margin * 2);
      const height = Math.min(popup.scrollHeight, maxHeight);
      const width = popup.getBoundingClientRect().width;
      const p = placePopup(anchor, { width, height }, { placement: 'bottom', align, gap: 4, margin });
      setPos({ left: p.left, top: p.top, maxHeight: Math.min(maxHeight, window.innerHeight - margin - p.top) });
    };
    place();
    // ResizeObserver is missing in jsdom (feature unit tests); the window resize still re-places.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (ro && popupRef.current) ro.observe(popupRef.current);
    window.addEventListener('resize', place);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [open, align]);

  // First focus inside the popup.
  useEffect(() => {
    if (!open || !pos) return;
    const popup = popupRef.current;
    if (!popup || popup.contains(document.activeElement)) return;
    const first = popup.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])') ?? focusableIn(popup)[0];
    (first ?? popup).focus();
  }, [open, pos]);

  // A press outside closes the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (popupRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      // A dialog opened from the menu sits outside it; leave the menu alone then.
      if (t instanceof Element && t.closest('[data-pv-layer="dialog"]')) return;
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, close]);

  const onPopupKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const popup = popupRef.current;
    if (!popup) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      triggerRef.current?.focus();
      return;
    }
    const target = e.target as HTMLElement;
    const inTextField = target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, select');
    const items = [...popup.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].filter((el) => el.getAttribute('aria-disabled') !== 'true');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (items.length === 0) return;
      e.preventDefault();
      const row = target.closest('.pv-menu-item-row');
      const currentItem = row?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]') ?? null;
      let i = currentItem ? items.indexOf(currentItem) : -1;
      if (inTextField && e.key === 'ArrowDown') i = -1;
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1;
      items[next].focus();
    } else if ((e.key === 'Home' || e.key === 'End') && !inTextField && items.length) {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1].focus();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !inTextField) {
      const row = target.closest('.pv-menu-item-row');
      if (!row) return;
      const action = row.querySelector<HTMLElement>('.pv-menu-item-action');
      const main = row.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]');
      if (e.key === 'ArrowRight' && action && target !== action) {
        e.preventDefault();
        action.focus();
      } else if (e.key === 'ArrowLeft' && main && target === action) {
        e.preventDefault();
        main.focus();
      }
    }
  };

  const triggerContent = Icon ? (
    <>
      <Icon className="pv-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />
      {showLabel && <span className="pv-button-text">{label}</span>}
    </>
  ) : (
    <>
      <span className="pv-button-text">{label}</span>
      <ChevronDown className="pv-icon pv-icon--small" size={14} strokeWidth={2} aria-hidden="true" />
    </>
  );

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={cx(
        'pv-button',
        Icon ? 'pv-button--ghost' : 'pv-button--secondary',
        Icon && !showLabel && 'pv-icon-button',
        'pv-menu-trigger',
        open && 'pv-menu-trigger--open',
        triggerClassName,
      )}
      aria-label={Icon && !showLabel ? label : undefined}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      disabled={disabled}
      onClick={() => setOpen(!open)}
      onKeyDown={(e) => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
          e.preventDefault();
          setOpen(true);
        }
      }}
    >
      {triggerContent}
    </button>
  );

  return (
    <>
      {Icon && !showLabel ? (
        <Tooltip content={label} shortcut={shortcut} disabled={open}>
          {trigger}
        </Tooltip>
      ) : shortcut ? (
        <Tooltip content={label} shortcut={shortcut} disabled={open}>
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      {open &&
        createPortal(
          <div
            ref={popupRef}
            id={menuId}
            role="menu"
            aria-label={label}
            tabIndex={-1}
            data-pv-layer="menu"
            className="pv-menu"
            style={{
              minWidth,
              left: pos?.left ?? -9999,
              top: pos?.top ?? -9999,
              maxHeight: pos?.maxHeight,
              visibility: pos ? 'visible' : 'hidden',
            }}
            onKeyDown={onPopupKeyDown}
          >
            <MenuContext.Provider value={{ close }}>{typeof children === 'function' ? children(close) : children}</MenuContext.Provider>
          </div>,
          document.body,
        )}
    </>
  );
}

/** `close()` of the enclosing menu, for custom content inside a Menu. */
export function useMenuClose(): () => void {
  const ctx = useContext(MenuContext);
  return ctx ? ctx.close : () => {};
}

export interface MenuItemAction {
  icon: LucideIcon;
  /** Accessible name and tooltip, for example "Remove from the viewer". */
  label: string;
  onAction(): void;
}

export interface MenuItemProps {
  children: ReactNode;
  onSelect?(): void;
  icon?: LucideIcon;
  /** Secondary text under the label. */
  description?: ReactNode;
  /** A shortcut shown at the right (display only; register it with useShortcut). */
  shortcut?: string;
  /** Shows a check mark; the item becomes a `menuitemcheckbox`. */
  checked?: boolean;
  disabled?: boolean;
  /** A trailing icon button in the same row (for example remove). */
  action?: MenuItemAction;
  /** Keep the menu open after choosing (default: it closes). */
  keepOpen?: boolean;
}

/** One entry of a Menu. */
export function MenuItem({ children, onSelect, icon: Icon, description, shortcut, checked, disabled, action, keepOpen }: MenuItemProps) {
  const ctx = useContext(MenuContext);
  const checkable = checked !== undefined;
  return (
    <div className={cx('pv-menu-item-row', disabled && 'pv-menu-item-row--disabled')}>
      <button
        type="button"
        role={checkable ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={checkable ? checked : undefined}
        aria-disabled={disabled || undefined}
        tabIndex={-1}
        className="pv-menu-item"
        onClick={() => {
          if (disabled) return;
          onSelect?.();
          if (!keepOpen) ctx?.close();
        }}
      >
        {checkable && (
          <span className="pv-menu-item-check" aria-hidden="true">
            {checked && <Check size={16} strokeWidth={2} />}
          </span>
        )}
        {Icon && <Icon className="pv-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        <span className="pv-menu-item-text">
          <span className="pv-menu-item-label">{children}</span>
          {description && <span className="pv-menu-item-description">{description}</span>}
        </span>
        {shortcut && <kbd className="pv-kbd">{formatShortcut(shortcut)}</kbd>}
      </button>
      {action && (
        <Tooltip content={action.label} placement="right">
          <button
            type="button"
            tabIndex={-1}
            aria-label={action.label}
            className="pv-button pv-icon-button pv-button--ghost pv-button--sm pv-menu-item-action"
            onClick={() => {
              action.onAction();
              if (!keepOpen) ctx?.close();
            }}
          >
            <action.icon className="pv-icon" size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </div>
  );
}

/** A thin line between groups of menu items. */
export function MenuSeparator() {
  return <div role="separator" className="pv-menu-separator" />;
}

/** A small heading inside a menu, or a line of explanatory text (for example an empty state). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="pv-menu-label">{children}</div>;
}
