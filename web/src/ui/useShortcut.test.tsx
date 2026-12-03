// @vitest-environment jsdom
import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';
import { Menu, MenuItem } from './Menu';
import { ShortcutRegistry, eventKey, matchesShortcut, parseShortcut, shortcuts, useShortcut } from './useShortcut';
import { Star } from 'lucide-react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? document.body): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  document.body.innerHTML = '';
});

function mount(ui: ReactElement): Root {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  act(() => root.render(ui));
  cleanups.push(() => act(() => root.unmount()));
  return root;
}

describe('parseShortcut', () => {
  it('reads the key strings of contracts section 10', () => {
    expect(parseShortcut('f')).toEqual({ ctrl: false, shift: false, key: 'f' });
    expect(parseShortcut('0')).toEqual({ ctrl: false, shift: false, key: '0' });
    expect(parseShortcut('Space')).toEqual({ ctrl: false, shift: false, key: 'Space' });
    expect(parseShortcut('ArrowLeft')).toEqual({ ctrl: false, shift: false, key: 'ArrowLeft' });
    expect(parseShortcut('Escape')).toEqual({ ctrl: false, shift: false, key: 'Escape' });
    expect(parseShortcut('Ctrl+z')).toEqual({ ctrl: true, shift: false, key: 'z' });
    expect(parseShortcut('Ctrl+Shift+z')).toEqual({ ctrl: true, shift: true, key: 'z' });
  });

  it('rejects strings not written as the contract says', () => {
    for (const bad of ['F', 'Ctrl+Z', ' ', 'space', 'Shift+Ctrl+z', 'ctrl+z', '', 'Ctrl+', 'arrowLeft', 'Alt+x']) {
      expect(() => parseShortcut(bad), bad).toThrow(/Invalid shortcut/);
    }
  });

  it('matches letters in either case and checks modifiers', () => {
    const f = parseShortcut('f');
    expect(matchesShortcut(f, { key: 'f', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })).toBe(true);
    expect(matchesShortcut(f, { key: 'F', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBe(true);
    expect(matchesShortcut(f, { key: 'f', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe(false);
    expect(matchesShortcut(f, { key: 'f', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false })).toBe(false);
    expect(matchesShortcut(f, { key: 'f', ctrlKey: false, metaKey: false, altKey: true, shiftKey: false })).toBe(false);
    const undo = parseShortcut('Ctrl+z');
    const redo = parseShortcut('Ctrl+Shift+z');
    const ctrlShiftZ = { key: 'Z', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true };
    expect(matchesShortcut(undo, ctrlShiftZ)).toBe(false);
    expect(matchesShortcut(redo, ctrlShiftZ)).toBe(true);
    expect(matchesShortcut(undo, { ...ctrlShiftZ, key: 'z', shiftKey: false })).toBe(true);
    expect(eventKey({ key: ' ' })).toBe('Space');
  });
});

describe('ShortcutRegistry', () => {
  it('throws on a duplicate registration when strict (development), and frees the key on removal', () => {
    const reg = new ShortcutRegistry({ strict: true });
    const remove = reg.register('g', () => {});
    expect(() => reg.register('g', () => {})).toThrow(/already registered/);
    remove();
    let again: (() => void) | undefined;
    expect(() => (again = reg.register('g', () => {}))).not.toThrow();
    // Every registry listens on window: free the key so this one does not take later key presses.
    again?.();
  });

  it('the shared registry is strict in tests (development mode)', () => {
    expect(shortcuts.strict).toBe(true);
  });

  it('logs and ignores a duplicate when not strict', () => {
    const reg = new ShortcutRegistry({ strict: false });
    const first = vi.fn();
    const second = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    cleanups.push(reg.register('d', first));
    cleanups.push(reg.register('d', second));
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    reg.handle(new KeyboardEvent('keydown', { key: 'd' }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('useShortcut', () => {
  function Probe({ k, fn, when }: { k: string; fn: () => void; when?: boolean | (() => boolean) }) {
    useShortcut(k, fn, { when });
    return null;
  }

  it('fires on the key, with the page body focused', () => {
    const fn = vi.fn();
    mount(<Probe k="h" fn={fn} />);
    const e = press('h');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    press('H', { shiftKey: true });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a plain letter does not fire with Ctrl, Alt or Meta held', () => {
    const fn = vi.fn();
    mount(<Probe k="i" fn={fn} />);
    press('i', { ctrlKey: true });
    press('i', { altKey: true });
    press('i', { metaKey: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it('Ctrl+z and Ctrl+Shift+z are distinct', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    mount(
      <>
        <Probe k="Ctrl+z" fn={undo} />
        <Probe k="Ctrl+Shift+z" fn={redo} />
      </>,
    );
    press('z', { ctrlKey: true });
    press('Z', { ctrlKey: true, shiftKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it('registering the same key twice throws in development', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount(<Probe k="x" fn={() => {}} />);
    expect(() => mount(<Probe k="x" fn={() => {}} />)).toThrow(/already registered/);
    error.mockRestore();
  });

  it('nothing fires while focus is in a text field, a select or a content-editable element', () => {
    const fn = vi.fn();
    const esc = vi.fn();
    mount(
      <>
        <Probe k="m" fn={fn} />
        <Probe k="Escape" fn={esc} />
      </>,
    );
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    editable.appendChild(inner);
    const number = document.createElement('input');
    number.type = 'number';
    document.body.append(input, textarea, select, editable, number);
    for (const el of [input, textarea, select, number]) {
      el.focus();
      press('m', {}, el);
      press('Escape', {}, el);
    }
    press('m', {}, inner);
    expect(fn).not.toHaveBeenCalled();
    expect(esc).not.toHaveBeenCalled();
    (document.activeElement as HTMLElement).blur();
    press('m', {}, document.body);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('nothing fires while a Dialog or a Menu is open', () => {
    const fn = vi.fn();
    mount(<Probe k="g" fn={fn} />);
    const root = mount(
      <Dialog open title="Test" onClose={() => {}}>
        text
      </Dialog>,
    );
    press('g', {}, document.body);
    expect(fn).not.toHaveBeenCalled();
    act(() =>
      root.render(
        <Dialog open={false} title="Test" onClose={() => {}}>
          text
        </Dialog>,
      ),
    );
    press('g', {}, document.body);
    expect(fn).toHaveBeenCalledTimes(1);

    mount(
      <Menu label="Test menu" icon={Star}>
        <MenuItem>One</MenuItem>
      </Menu>,
    );
    const trigger = document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    act(() => trigger.click());
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    press('g', {}, document.body);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('Space and arrows do not fire while a button, slider or checkbox has focus; letters do', () => {
    const space = vi.fn();
    const left = vi.fn();
    const letter = vi.fn();
    mount(
      <>
        <Probe k="Space" fn={space} />
        <Probe k="ArrowLeft" fn={left} />
        <Probe k="f" fn={letter} />
      </>,
    );
    const button = document.createElement('button');
    const range = document.createElement('input');
    range.type = 'range';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const roleSlider = document.createElement('div');
    roleSlider.setAttribute('role', 'slider');
    roleSlider.tabIndex = 0;
    document.body.append(button, range, checkbox, roleSlider);
    for (const el of [button, range, checkbox, roleSlider]) {
      el.focus();
      press(' ', {}, el);
      press('ArrowLeft', {}, el);
    }
    expect(space).not.toHaveBeenCalled();
    expect(left).not.toHaveBeenCalled();
    button.focus();
    press('f', {}, button);
    expect(letter).toHaveBeenCalledTimes(1);
    button.blur();
    press(' ', {}, document.body);
    press('ArrowLeft', {}, document.body);
    expect(space).toHaveBeenCalledTimes(1);
    expect(left).toHaveBeenCalledTimes(1);
  });

  it('honours `when`, read at the time of the key press', () => {
    const fn = vi.fn();
    let enabled = false;
    mount(<Probe k="w" fn={fn} when={() => enabled} />);
    press('w', {}, document.body);
    expect(fn).not.toHaveBeenCalled();
    enabled = true;
    press('w', {}, document.body);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('unregisters on unmount', () => {
    const fn = vi.fn();
    const root = mount(<Probe k="e" fn={fn} />);
    act(() => root.render(<></>));
    press('e', {}, document.body);
    expect(fn).not.toHaveBeenCalled();
    expect(shortcuts.keys()).not.toContain('e');
  });
});
