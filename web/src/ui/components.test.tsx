// @vitest-environment jsdom
import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Star } from 'lucide-react';
import { ConfirmDialog, Dialog } from './Dialog';
import { NumberField, parseNumber } from './fields';
import { isLayerOpen } from './internal';
import { Menu, MenuItem } from './Menu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function key(target: EventTarget, k: string, init: KeyboardEventInit = {}): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  });
}

describe('parseNumber', () => {
  it('reads plain numbers with a point or a comma', () => {
    expect(parseNumber('12')).toBe(12);
    expect(parseNumber(' -3.5 ')).toBe(-3.5);
    expect(parseNumber('2,25')).toBe(2.25);
    expect(parseNumber('.5')).toBe(0.5);
    expect(parseNumber('1e2')).toBe(100);
  });
  it('rejects anything else', () => {
    for (const bad of ['', 'abc', '1..2', '12mm', '--1', 'Infinity', 'NaN']) expect(parseNumber(bad), bad).toBeNull();
  });
});

describe('NumberField', () => {
  function setup(props: Partial<Parameters<typeof NumberField>[0]> = {}) {
    const onChange = vi.fn();
    mount(<NumberField label="Distance" value={10} onChange={onChange} min={0} max={50} unit="mm" {...props} />);
    const input = document.querySelector<HTMLInputElement>('input')!;
    return { onChange, input };
  }
  function type(input: HTMLInputElement, text: string) {
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('is a labelled spinbutton showing the value (shared formatNumber, trailing zeros trimmed)', () => {
    const { input } = setup();
    expect(input.getAttribute('role')).toBe('spinbutton');
    expect(input.value).toBe('10');
    expect(document.querySelector('label')?.textContent).toContain('Distance');
  });

  it('commits a typed value on Enter, clamped', () => {
    const { input, onChange } = setup();
    act(() => input.focus());
    type(input, '80');
    expect(onChange).not.toHaveBeenCalled();
    key(input, 'Enter');
    expect(onChange).toHaveBeenCalledWith(50);
  });

  it('Escape restores the value and commits nothing; invalid text is not committed', () => {
    const { input, onChange } = setup();
    act(() => input.focus());
    type(input, '33');
    key(input, 'Escape');
    expect(input.value).toBe('10');
    type(input, 'abc');
    key(input, 'Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    act(() => input.blur());
    expect(input.value).toBe('10');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('arrows step by `step`, Shift by ten steps', () => {
    const { input, onChange } = setup({ step: 0.5 });
    act(() => input.focus());
    key(input, 'ArrowUp');
    expect(onChange).toHaveBeenLastCalledWith(10.5);
    key(input, 'ArrowDown', { shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(5);
  });
});

describe('Dialog', () => {
  it('is a modal dialog with a title; Escape closes it and focus returns', () => {
    const onClose = vi.fn();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const root = mount(
      <Dialog open title="Delete model" onClose={onClose}>
        Body text
      </Dialog>,
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Delete model');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(isLayerOpen()).toBe(true);
    key(document.activeElement!, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => root.render(<Dialog open={false} title="Delete model" onClose={onClose} />));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(isLayerOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('ConfirmDialog calls confirm or cancel', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    mount(
      <ConfirmDialog open title="Delete?" confirmLabel="Delete" danger onConfirm={onConfirm} onCancel={onCancel}>
        This cannot be undone.
      </ConfirmDialog>,
    );
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.pv-dialog-footer button')];
    const confirm = buttons.find((b) => b.textContent === 'Delete')!;
    const cancel = buttons.find((b) => b.textContent === 'Cancel')!;
    act(() => cancel.click());
    act(() => confirm.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Menu', () => {
  function open(items: ReactElement) {
    mount(
      <Menu label="Views" icon={Star}>
        {items}
      </Menu>,
    );
    const trigger = document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    act(() => trigger.click());
    return trigger;
  }

  it('opens from its trigger, focuses the first item and moves with the arrow keys', () => {
    const trigger = open(
      <>
        <MenuItem>One</MenuItem>
        <MenuItem disabled>Two</MenuItem>
        <MenuItem>Three</MenuItem>
      </>,
    );
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-label') ?? trigger.textContent).toContain('Views');
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(items[2]);
    key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(items[0]);
    key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(items[2]);
  });

  it('choosing an item calls it and closes; Escape closes and returns focus to the trigger', () => {
    const one = vi.fn();
    const trigger = open(<MenuItem onSelect={one}>One</MenuItem>);
    act(() => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
    expect(one).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    act(() => trigger.click());
    expect(isLayerOpen()).toBe(true);
    key(document.activeElement!, 'Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(isLayerOpen()).toBe(false);
  });

  it('a checked item is a menuitemcheckbox; keepOpen leaves the menu open; the row action runs alone', () => {
    const select = vi.fn();
    const remove = vi.fn();
    open(
      <>
        <MenuItem checked onSelect={select} keepOpen>
          Grid
        </MenuItem>
        <MenuItem onSelect={select} action={{ icon: Star, label: 'Remove', onAction: remove }}>
          Recent
        </MenuItem>
      </>,
    );
    const check = document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
    expect(check.getAttribute('aria-checked')).toBe('true');
    act(() => check.click());
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    act(() => document.querySelector<HTMLElement>('[aria-label="Remove"]')!.click());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('closes on a click outside', () => {
    open(<MenuItem>One</MenuItem>);
    act(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});
