import { useState } from 'react';
import type { CSSProperties, HTMLAttributes, MouseEventHandler, ReactNode } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronRight, Info, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ICON_SIZE, ICON_STROKE, IconButton } from './Button';
import { cx, usePvId } from './internal';

// --- PanelSection ----------------------------------------------------------------------------

export interface PanelSectionProps {
  /** Section heading, sentence case. */
  title: string;
  /** Controls at the right of the heading (icon buttons). */
  actions?: ReactNode;
  children?: ReactNode;
  /** The heading toggles the content. */
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  className?: string;
}

/** One titled block in the left panel. Every panel slot component renders one or more of these. */
export function PanelSection({ title, actions, children, collapsible, defaultCollapsed, className }: PanelSectionProps) {
  const [collapsed, setCollapsed] = useState(Boolean(collapsible && defaultCollapsed));
  const contentId = usePvId('pv-section');
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <section className={cx('pv-panel-section', className)} aria-label={title}>
      <header className="pv-panel-section-header">
        {collapsible ? (
          <button
            type="button"
            className="pv-panel-section-toggle"
            aria-expanded={!collapsed}
            aria-controls={contentId}
            onClick={() => setCollapsed(!collapsed)}
          >
            <Chevron size={16} strokeWidth={2} aria-hidden="true" />
            <h3 className="pv-panel-section-title">{title}</h3>
          </button>
        ) : (
          <h3 className="pv-panel-section-title">{title}</h3>
        )}
        {actions && <div className="pv-panel-section-actions">{actions}</div>}
      </header>
      {!collapsed && children !== undefined && children !== null && (
        <div id={contentId} className="pv-panel-section-body">
          {children}
        </div>
      )}
    </section>
  );
}

// --- Notice ----------------------------------------------------------------------------------

export type NoticeKind = 'info' | 'warning' | 'error';

export interface NoticeProps {
  /** Default `info`. */
  kind?: NoticeKind;
  title?: ReactNode;
  children?: ReactNode;
  /** Shows a close button. */
  onDismiss?(): void;
  /** A button or link under the text (for example Retry). */
  action?: ReactNode;
  className?: string;
}

const NOTICE_ICONS: Record<NoticeKind, LucideIcon> = { info: Info, warning: AlertTriangle, error: AlertCircle };

/** A short message: info, warning or error. Errors are announced to screen readers at once. */
export function Notice({ kind = 'info', title, children, onDismiss, action, className }: NoticeProps) {
  const Icon = NOTICE_ICONS[kind];
  return (
    <div className={cx('pv-notice', `pv-notice--${kind}`, className)} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon className="pv-notice-icon" size={ICON_SIZE} strokeWidth={ICON_STROKE} aria-hidden="true" />
      <div className="pv-notice-content">
        {title && <div className="pv-notice-title">{title}</div>}
        {children && <div className="pv-notice-text">{children}</div>}
        {action && <div className="pv-notice-action">{action}</div>}
      </div>
      {onDismiss && <IconButton icon={X} label="Dismiss" size="sm" className="pv-notice-dismiss" onClick={onDismiss} />}
    </div>
  );
}

// --- EmptyState ------------------------------------------------------------------------------

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  /** A button under the text. */
  action?: ReactNode;
  /** Compact variant for panels and menus. */
  compact?: boolean;
  className?: string;
}

/** What to show where there is nothing yet, with a hint about what to do. */
export function EmptyState({ icon: Icon, title, children, action, compact, className }: EmptyStateProps) {
  return (
    <div className={cx('pv-empty', compact && 'pv-empty--compact', className)}>
      {Icon && <Icon className="pv-empty-icon" size={compact ? 24 : 40} strokeWidth={1.5} aria-hidden="true" />}
      <div className="pv-empty-title">{title}</div>
      {children && <div className="pv-empty-text">{children}</div>}
      {action && <div className="pv-empty-action">{action}</div>}
    </div>
  );
}

// --- Progress --------------------------------------------------------------------------------

export interface ProgressProps {
  /** 0 to 1; omit for an indeterminate bar. */
  value?: number;
  /** What is in progress, for example "Exporting model". Also the accessible name. */
  label: string;
  /** Show the label above the bar. Default true. */
  showLabel?: boolean;
  /** Secondary text under the bar. */
  detail?: ReactNode;
  className?: string;
}

/** A progress bar, determinate or indeterminate. */
export function Progress({ value, label, showLabel = true, detail, className }: ProgressProps) {
  const determinate = value !== undefined && Number.isFinite(value);
  const pct = determinate ? Math.round(Math.min(1, Math.max(0, value!)) * 100) : undefined;
  return (
    <div className={cx('pv-progress', className)}>
      {showLabel && (
        <div className="pv-progress-head">
          <span className="pv-progress-label">{label}</span>
          {determinate && <span className="pv-progress-value">{pct} %</span>}
        </div>
      )}
      <div
        className={cx('pv-progress-track', !determinate && 'pv-progress-track--indeterminate')}
        role="progressbar"
        aria-label={label}
        aria-valuemin={determinate ? 0 : undefined}
        aria-valuemax={determinate ? 100 : undefined}
        aria-valuenow={pct}
      >
        <div className="pv-progress-bar" style={determinate ? { width: `${pct}%` } : undefined} />
      </div>
      {detail && <div className="pv-progress-detail">{detail}</div>}
    </div>
  );
}

// --- Small pieces ----------------------------------------------------------------------------

export interface TagProps {
  children: ReactNode;
  /** Default `neutral`. */
  tone?: 'neutral' | 'accent' | 'warning' | 'error';
  title?: string;
}

/** A small label next to a name, for example "reference" or "hidden". */
export function Tag({ children, tone = 'neutral', title }: TagProps) {
  return (
    <span className={cx('pv-tag', `pv-tag--${tone}`)} title={title}>
      {children}
    </span>
  );
}

export interface SwatchProps {
  /** CSS colour, for example a palette entry. */
  color: string;
  /** Draw it as translucent (reference parts). */
  translucent?: boolean;
  /** Accessible description; omit when the colour is decorative. */
  label?: string;
}

/** A small colour square (a part's colour in a list). */
export function Swatch({ color, translucent, label }: SwatchProps) {
  return (
    <span
      className={cx('pv-swatch', translucent && 'pv-swatch--translucent')}
      style={{ ['--pv-swatch-color' as string]: color } as CSSProperties}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export interface ListProps {
  children: ReactNode;
  /** Accessible name of the list. */
  label?: string;
  className?: string;
}

/** A vertical list of ListItem rows. */
export function List({ children, label, className }: ListProps) {
  return (
    <div role="list" aria-label={label} className={cx('pv-list', className)}>
      {children}
    </div>
  );
}

export interface ListItemProps {
  /** The row's main text. */
  children: ReactNode;
  /** Before the text: a Swatch, an icon. */
  leading?: ReactNode;
  /** Secondary text under the main text. */
  detail?: ReactNode;
  /** After the text: tags, small icon buttons. */
  trailing?: ReactNode;
  selected?: boolean;
  /** Highlighted from elsewhere (for example the part is hovered in 3D). */
  highlighted?: boolean;
  /** Drawn dimmed (for example a hidden part). */
  muted?: boolean;
  /** Makes the main area a button. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onMouseEnter?: MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: MouseEventHandler<HTMLDivElement>;
  /** Accessible name of the main button when the text alone is not enough. */
  buttonLabel?: string;
  className?: string;
}

/** One row of a List: leading visual, text, trailing controls. */
export function ListItem({ children, leading, detail, trailing, selected, highlighted, muted, onClick, onMouseEnter, onMouseLeave, buttonLabel, className }: ListItemProps) {
  const body = (
    <>
      {leading && <span className="pv-list-item-leading">{leading}</span>}
      <span className="pv-list-item-text">
        <span className="pv-list-item-label">{children}</span>
        {detail && <span className="pv-list-item-detail">{detail}</span>}
      </span>
    </>
  );
  return (
    <div
      role="listitem"
      className={cx('pv-list-item', selected && 'pv-list-item--selected', highlighted && 'pv-list-item--highlighted', muted && 'pv-list-item--muted', className)}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {onClick ? (
        <button type="button" className="pv-list-item-main" onClick={onClick} aria-pressed={selected} aria-label={buttonLabel}>
          {body}
        </button>
      ) : (
        <div className="pv-list-item-main">{body}</div>
      )}
      {trailing && <span className="pv-list-item-trailing">{trailing}</span>}
    </div>
  );
}

type Gap = 1 | 2 | 3 | 4 | 6;

export interface StackProps extends HTMLAttributes<HTMLDivElement> {
  /** Spacing step from tokens.css (`--pv-space-N`). Default 2. */
  gap?: Gap;
}

/** Children in a column with token spacing. */
export function Stack({ gap = 2, className, style, ...rest }: StackProps) {
  return <div className={cx('pv-stack', className)} style={{ gap: `var(--pv-space-${gap})`, ...style }} {...rest} />;
}

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  gap?: Gap;
  /** Default `center`. */
  align?: 'start' | 'center' | 'end' | 'stretch';
  /** Default `start`. */
  justify?: 'start' | 'center' | 'end' | 'between';
  wrap?: boolean;
}

/** Children in a row with token spacing. */
export function Row({ gap = 2, align = 'center', justify = 'start', wrap, className, style, ...rest }: RowProps) {
  const justifyContent = justify === 'between' ? 'space-between' : justify === 'start' ? 'flex-start' : justify === 'end' ? 'flex-end' : 'center';
  const alignItems = align === 'start' ? 'flex-start' : align === 'end' ? 'flex-end' : align;
  return (
    <div
      className={cx('pv-row', className)}
      style={{ gap: `var(--pv-space-${gap})`, alignItems, justifyContent, flexWrap: wrap ? 'wrap' : 'nowrap', ...style }}
      {...rest}
    />
  );
}

export interface TextProps {
  children: ReactNode;
  /** Default `body`. */
  variant?: 'body' | 'muted' | 'small' | 'strong' | 'mono';
  as?: 'span' | 'p' | 'div';
  className?: string;
}

/** Text in one of the kit's styles. */
export function Text({ children, variant = 'body', as: As = 'span', className }: TextProps) {
  return <As className={cx('pv-text', `pv-text--${variant}`, className)}>{children}</As>;
}

/** Text for screen readers only. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="pv-visually-hidden">{children}</span>;
}
