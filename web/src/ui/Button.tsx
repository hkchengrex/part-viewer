import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from './internal';
import { Tooltip } from './Tooltip';

/** Icon size used by every control (contracts section 10: one size). */
export const ICON_SIZE = 18;
const ICON_STROKE = 1.75;

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Default `secondary`. */
  variant?: ButtonVariant;
  /** Default `md`. */
  size?: ButtonSize;
  /** Optional icon before the text. */
  icon?: LucideIcon;
  /** Visible text. */
  children: ReactNode;
  /** Optional tooltip (for a longer explanation than the text). */
  tooltip?: string;
  /** Shortcut shown in the tooltip. */
  shortcut?: string;
}

/** A button with a visible text label, optionally with an icon (for example "Open files"). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, children, className, type = 'button', tooltip, shortcut, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      className={cx('pv-button', `pv-button--${variant}`, size === 'sm' && 'pv-button--sm', className)}
      {...rest}
    >
      {Icon && <Icon className="pv-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      <span className="pv-button-text">{children}</span>
    </button>
  );
  return tooltip || shortcut ? (
    <Tooltip content={tooltip ?? null} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: LucideIcon;
  /** Accessible name and tooltip text, sentence case. */
  label: string;
  /** Shortcut shown in the tooltip, written as in contracts section 10. */
  shortcut?: string;
  /** Default `ghost`. */
  variant?: ButtonVariant;
  /** Default `md` (32 px); `sm` (26 px) for rows in lists. */
  size?: ButtonSize;
  /** Tooltip side. Default `bottom`. */
  tooltipPlacement?: 'bottom' | 'top' | 'left' | 'right';
}

/** An icon-only button. Its label is its accessible name and its tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, shortcut, variant = 'ghost', size = 'md', className, type = 'button', tooltipPlacement, ...rest },
  ref,
) {
  return (
    <Tooltip content={label} shortcut={shortcut} placement={tooltipPlacement}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        className={cx('pv-button', 'pv-icon-button', `pv-button--${variant}`, size === 'sm' && 'pv-button--sm', className)}
        {...rest}
      >
        <Icon className="pv-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
    </Tooltip>
  );
});

export interface ToggleButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'aria-pressed' | 'onChange'> {
  icon: LucideIcon;
  /** Accessible name and tooltip text: the name of the thing that is switched on or off. */
  label: string;
  pressed: boolean;
  onPressedChange(pressed: boolean): void;
  shortcut?: string;
  size?: ButtonSize;
  tooltipPlacement?: 'bottom' | 'top' | 'left' | 'right';
}

/** An icon button that stays pressed while its function is on (`aria-pressed`). */
export const ToggleButton = forwardRef<HTMLButtonElement, ToggleButtonProps>(function ToggleButton(
  { icon: Icon, label, pressed, onPressedChange, shortcut, size = 'md', className, onClick, tooltipPlacement, ...rest },
  ref,
) {
  return (
    <Tooltip content={label} shortcut={shortcut} placement={tooltipPlacement}>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        className={cx('pv-button', 'pv-icon-button', 'pv-toggle-button', 'pv-button--ghost', size === 'sm' && 'pv-button--sm', className)}
        onClick={(e) => {
          onClick?.(e);
          if (!e.defaultPrevented) onPressedChange(!pressed);
        }}
        {...rest}
      >
        <Icon className="pv-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
    </Tooltip>
  );
});

export { ICON_STROKE };
