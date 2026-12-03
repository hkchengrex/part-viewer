// Keyboard shortcuts (contracts section 10).
//
// Key strings are written exactly as in the contract's table: a KeyboardEvent.key value, a single
// letter in lower case, the space bar as `Space`, optionally prefixed by `Ctrl+` and then `Shift+`.
// Letters match in either case.
//
// - A shortcut without Ctrl does not fire while Ctrl, Alt or Meta is held. One with Ctrl needs Ctrl
//   (or Cmd) and fires only when Shift is held exactly as written.
// - Registering the same key twice throws in development (and is ignored, with an error logged, in a
//   production build).
// - Nothing fires while focus is in a text field, a select or a content-editable element, or while a
//   Dialog or Menu is open.
// - Space and the arrow keys also do not fire while a button, slider, checkbox or other interactive
//   control has focus; the control keeps its native behaviour.

import { useEffect, useRef } from 'react';
import { isLayerOpen } from './internal';

export interface ParsedShortcut {
  ctrl: boolean;
  shift: boolean;
  /** The KeyboardEvent.key value, letters in lower case, the space bar as `Space`. */
  key: string;
}

export interface ShortcutOptions {
  /** The shortcut fires only while this is true (or returns true). Default: always. */
  when?: boolean | (() => boolean);
}

const NAMED_KEY = /^[A-Z][A-Za-z0-9]*$/;

/** Parses and checks a key string; throws on anything not written as the contract says. */
export function parseShortcut(spec: string): ParsedShortcut {
  let rest = spec;
  let ctrl = false;
  let shift = false;
  if (rest.startsWith('Ctrl+') && rest.length > 5) {
    ctrl = true;
    rest = rest.slice(5);
  }
  if (rest.startsWith('Shift+') && rest.length > 6) {
    shift = true;
    rest = rest.slice(6);
  }
  const single = [...rest].length === 1;
  const valid =
    (single && rest !== ' ' && rest.toLowerCase() === rest) || // a character; letters in lower case
    (!single && NAMED_KEY.test(rest) && rest !== 'Ctrl' && rest !== 'Shift' && rest !== 'Control');
  if (!valid) {
    throw new Error(
      `Invalid shortcut "${spec}". Write a KeyboardEvent.key value with letters in lower case and the space bar as "Space", optionally prefixed by "Ctrl+" and then "Shift+" (for example "f", "ArrowLeft", "Ctrl+Shift+z").`,
    );
  }
  return { ctrl, shift, key: rest };
}

function canonical(p: ParsedShortcut): string {
  return `${p.ctrl ? 'Ctrl+' : ''}${p.shift ? 'Shift+' : ''}${p.key}`;
}

/** The key of an event in the contract's notation: letters lower case, the space bar as `Space`. */
export function eventKey(e: Pick<KeyboardEvent, 'key'>): string {
  if (e.key === ' ' || e.key === 'Spacebar') return 'Space';
  return [...e.key].length === 1 ? e.key.toLowerCase() : e.key;
}

/** True when the event matches the parsed shortcut, modifiers included. */
export function matchesShortcut(p: ParsedShortcut, e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  if (eventKey(e) !== p.key) return false;
  if (e.altKey) return false;
  if (p.ctrl) {
    if (!(e.ctrlKey || e.metaKey)) return false;
    return e.shiftKey === p.shift;
  }
  if (e.ctrlKey || e.metaKey) return false;
  if (p.shift && !e.shiftKey) return false;
  return true;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'password', 'url', 'tel', 'number', 'date', 'datetime-local', 'month', 'time', 'week', '']);

/** Focus is in a text field, a select or a content-editable element. */
export function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has(((el as HTMLInputElement).getAttribute('type') ?? '').toLowerCase());
  if ((el as HTMLElement).isContentEditable) return true;
  return el.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

const INTERACTIVE_ROLES =
  '[role="button"], [role="slider"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="spinbutton"], [role="combobox"], [role="listbox"], [role="scrollbar"], [role="treeitem"]';

/** A button, slider, checkbox, link or other interactive control (its own keys win over Space and arrows). */
export function isInteractiveControl(el: Element | null): boolean {
  if (!el || el === document.body || el === document.documentElement) return false;
  const tag = el.tagName;
  if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY') return true;
  if (tag === 'A' && el.hasAttribute('href')) return true;
  return el.matches(INTERACTIVE_ROLES);
}

const NAVIGATION_KEYS = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

interface Registration {
  parsed: ParsedShortcut;
  handler: (e: KeyboardEvent) => void;
  when?: () => boolean;
}

/** A set of shortcuts bound to one window. The app uses one shared registry; tests may make their own. */
export class ShortcutRegistry {
  private readonly byKey = new Map<string, Registration>();
  private listening: Window | null = null;
  /** Throw on a duplicate key (true in development). */
  strict: boolean;

  constructor(opts: { strict?: boolean } = {}) {
    this.strict = opts.strict ?? Boolean(import.meta.env?.DEV);
  }

  /** Registers a shortcut; returns its remover. Throws on an invalid key string, and on a duplicate when strict. */
  register(key: string, handler: (e: KeyboardEvent) => void, opts: { when?: () => boolean } = {}): () => void {
    const parsed = parseShortcut(key);
    const id = canonical(parsed);
    if (this.byKey.has(id)) {
      const message = `The shortcut "${key}" is already registered. Each key belongs to one feature (contracts section 10).`;
      if (this.strict) throw new Error(message);
      console.error(message);
      return () => {};
    }
    const reg: Registration = { parsed, handler, when: opts.when };
    this.byKey.set(id, reg);
    this.listen();
    return () => {
      if (this.byKey.get(id) === reg) this.byKey.delete(id);
    };
  }

  /** Registered key strings, in canonical form. */
  keys(): string[] {
    return [...this.byKey.keys()];
  }

  /** Handles one keydown; returns true when a shortcut fired. Exposed for tests. */
  handle(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.isComposing) return false;
    if (isLayerOpen()) return false;
    const target = (e.target instanceof Element ? e.target : null) ?? document.activeElement;
    const focused = document.activeElement && document.activeElement !== document.body ? document.activeElement : target;
    if (isTextEntry(target) || isTextEntry(focused)) return false;
    const key = eventKey(e);
    if (NAVIGATION_KEYS.has(key) && (isInteractiveControl(target) || isInteractiveControl(focused))) return false;
    for (const reg of this.byKey.values()) {
      if (!matchesShortcut(reg.parsed, e)) continue;
      if (reg.when && !reg.when()) continue;
      e.preventDefault();
      reg.handler(e);
      return true;
    }
    return false;
  }

  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = window;
    window.addEventListener('keydown', (e) => {
      this.handle(e);
    });
  }
}

/** The registry every `useShortcut` call uses. */
export const shortcuts = new ShortcutRegistry();

/**
 * Registers a keyboard shortcut while the component is mounted. `key` is written as in contracts
 * section 10. The handler may change between renders; the registration does not.
 */
export function useShortcut(key: string, handler: (e: KeyboardEvent) => void, opts: ShortcutOptions = {}): void {
  const handlerRef = useRef(handler);
  const whenRef = useRef(opts.when);
  handlerRef.current = handler;
  whenRef.current = opts.when;
  useEffect(
    () =>
      shortcuts.register(key, (e) => handlerRef.current(e), {
        when: () => {
          const w = whenRef.current;
          return w === undefined ? true : typeof w === 'function' ? w() : w;
        },
      }),
    [key],
  );
}
