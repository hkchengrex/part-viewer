import { forwardRef, useEffect, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { formatNumber } from '@shared/format';
import { cx, usePvId } from './internal';

interface FieldFrameProps {
  id: string;
  label: string;
  hideLabel?: boolean;
  /** Text next to the label, at the right (for example a slider's value). */
  aside?: ReactNode;
  hint?: ReactNode;
  className?: string;
  inline?: boolean;
  children: ReactNode;
}

function FieldFrame({ id, label, hideLabel, aside, hint, className, inline, children }: FieldFrameProps) {
  return (
    <div className={cx('pv-field', inline && 'pv-field--inline', className)}>
      {(!hideLabel || aside) && (
        <div className={cx('pv-field-head', hideLabel && 'pv-field-head--aside-only')}>
          <label htmlFor={id} className={cx('pv-field-label', hideLabel && 'pv-visually-hidden')}>
            {label}
          </label>
          {aside !== undefined && <span className="pv-field-aside">{aside}</span>}
        </div>
      )}
      {hideLabel && !aside && (
        <label htmlFor={id} className="pv-visually-hidden">
          {label}
        </label>
      )}
      {children}
      {hint && <div className="pv-field-hint">{hint}</div>}
    </div>
  );
}

// --- Select ----------------------------------------------------------------------------------

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange(value: NoInfer<T>): void;
  /** Keep the label for screen readers only (it is still the accessible name). */
  hideLabel?: boolean;
  /** Label to the left of the control instead of above it. */
  inline?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  className?: string;
}

/** A labelled drop-down list (native select, so keyboard and screen readers work as usual). */
export function Select<T extends string = string>({ label, value, options, onChange, hideLabel, inline, disabled, hint, className }: SelectProps<T>) {
  const id = usePvId('pv-select');
  return (
    <FieldFrame id={id} label={label} hideLabel={hideLabel} inline={inline} hint={hint} className={className}>
      <div className="pv-select-wrap">
        <select id={id} className="pv-input pv-select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    </FieldFrame>
  );
}

// --- Slider ----------------------------------------------------------------------------------

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Default 1. Use `'any'` for a continuous slider. */
  step?: number | 'any';
  /** Called continuously while dragging and on each key press. */
  onChange(value: number): void;
  /** Called once when a drag or key press ends (pointer up, key up). */
  onCommit?(value: number): void;
  /** Shows the value next to the label. Default: one decimal. */
  formatValue?(value: number): string;
  /** Show the value next to the label. Default true. */
  showValue?: boolean;
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
}

/** A labelled range slider that shows its current value. */
export function Slider({ label, value, min, max, step = 1, onChange, onCommit, formatValue, showValue = true, hideLabel, disabled, className }: SliderProps) {
  const id = usePvId('pv-slider');
  const shown = formatValue ? formatValue(value) : formatNumber(value, 1);
  const fraction = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return (
    <FieldFrame id={id} label={label} hideLabel={hideLabel} aside={showValue ? shown : undefined} className={className}>
      <input
        id={id}
        type="range"
        className="pv-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={shown}
        style={{ ['--pv-slider-fill' as string]: `${fraction * 100}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
      />
    </FieldFrame>
  );
}

// --- NumberField -----------------------------------------------------------------------------

export interface NumberFieldProps {
  label: string;
  /** null shows an empty field. */
  value: number | null;
  /** Called with a valid, clamped number when the user presses Enter, leaves the field, or steps with the arrow keys. */
  onChange(value: number): void;
  min?: number;
  max?: number;
  /** Arrow key step. Default 1; Shift multiplies it by 10. */
  step?: number;
  /** Decimals shown when not editing. Default 1. */
  decimals?: number;
  /** Unit text after the number, for example `mm` or `°`. */
  unit?: string;
  hideLabel?: boolean;
  inline?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}

function clampValue(v: number, min?: number, max?: number): number {
  let out = v;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

/**
 * A labelled number entry. Typing keeps a draft; Enter or leaving the field commits it (clamped to
 * min and max), Escape restores the last value. Invalid text is marked and not committed: it stays on
 * Enter and is dropped when focus leaves.
 * ArrowUp and ArrowDown step by `step` (Shift: 10 x).
 */
export function NumberField({ label, value, onChange, min, max, step = 1, decimals = 1, unit, hideLabel, inline, disabled, placeholder, className }: NumberFieldProps) {
  const id = usePvId('pv-number');
  const shown = value === null || !Number.isFinite(value) ? '' : formatNumber(value, decimals);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? shown;
  const parsed = parseNumber(text);
  const invalid = draft !== null && draft.trim() !== '' && parsed === null;

  useEffect(() => {
    setDraft(null);
  }, [value]);

  /** Commits the draft. Invalid text stays (marked) on Enter so the user can fix it; leaving the field drops it. */
  const commit = (keepInvalid = false) => {
    if (draft === null) return;
    const n = parseNumber(draft);
    if (n === null && keepInvalid && draft.trim() !== '') return;
    setDraft(null);
    if (n !== null) {
      const c = clampValue(n, min, max);
      if (c !== value) onChange(c);
    }
  };

  return (
    <FieldFrame id={id} label={label} hideLabel={hideLabel} inline={inline} className={className}>
      <div className={cx('pv-number', invalid && 'pv-number--invalid', disabled && 'pv-number--disabled')}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          role="spinbutton"
          aria-valuenow={value ?? undefined}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-invalid={invalid || undefined}
          className="pv-input pv-number-input"
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(true);
            } else if (e.key === 'Escape') {
              if (draft !== null) {
                e.preventDefault();
                e.stopPropagation();
                setDraft(null);
              }
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const base = parseNumber(text) ?? value ?? 0;
              const delta = (e.shiftKey ? 10 : 1) * step * (e.key === 'ArrowUp' ? 1 : -1);
              const next = clampValue(roundTo(base + delta, 10), min, max);
              setDraft(null);
              if (next !== value) onChange(next);
            }
          }}
        />
        {unit && (
          <span className="pv-number-unit" aria-hidden="true">
            {unit}
          </span>
        )}
      </div>
    </FieldFrame>
  );
}

function roundTo(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

/** Parses user input: accepts a comma as decimal separator; null when it is not a finite number. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// --- TextField -------------------------------------------------------------------------------

export interface TextFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  hideLabel?: boolean;
  /** `search` adds the native clear behaviour. Default `text`. */
  type?: 'text' | 'search';
  /** A multi-line text area. */
  multiline?: boolean;
  rows?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Called on Enter (single line only). */
  onEnter?(): void;
  maxLength?: number;
  hint?: ReactNode;
  className?: string;
}

/** A labelled single- or multi-line text entry. */
export const TextField = forwardRef<HTMLInputElement | HTMLTextAreaElement, TextFieldProps>(function TextField(
  { label, value, onChange, placeholder, hideLabel, type = 'text', multiline, rows = 3, disabled, autoFocus, onEnter, maxLength, hint, className },
  ref,
) {
  const id = usePvId('pv-text');
  return (
    <FieldFrame id={id} label={label} hideLabel={hideLabel} hint={hint} className={className}>
      {multiline ? (
        <textarea
          ref={ref as Ref<HTMLTextAreaElement>}
          id={id}
          className="pv-input pv-textarea"
          value={value}
          rows={rows}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          ref={ref as Ref<HTMLInputElement>}
          id={id}
          type={type}
          className="pv-input"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={maxLength}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
        />
      )}
    </FieldFrame>
  );
});

// --- Checkbox --------------------------------------------------------------------------------

export interface CheckboxProps {
  label: ReactNode;
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
  /** Secondary text under the label. */
  description?: ReactNode;
  className?: string;
}

/** A checkbox with its label to the right. */
export function Checkbox({ label, checked, onChange, disabled, description, className }: CheckboxProps) {
  const id = usePvId('pv-checkbox');
  return (
    <div className={cx('pv-checkbox', disabled && 'pv-checkbox--disabled', className)}>
      <input id={id} type="checkbox" className="pv-checkbox-input" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="pv-checkbox-label">
        <span>{label}</span>
        {description && <span className="pv-checkbox-description">{description}</span>}
      </label>
    </div>
  );
}
