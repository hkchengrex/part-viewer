import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { cx, focusableIn, useFocusTrap, useLayer, usePvId } from './internal';

export interface DialogProps {
  open: boolean;
  /** Sentence case; also the dialog's accessible name. */
  title: string;
  /** Called on Escape, the close button or a click on the backdrop (unless `dismissible` is false). */
  onClose(): void;
  children?: ReactNode;
  /** Buttons at the bottom right, for example Cancel and Apply. */
  footer?: ReactNode;
  /** False for a dialog the user cannot dismiss (a progress dialog): no close button, Escape does nothing. Default true. */
  dismissible?: boolean;
  /** Width in px. Default 440. */
  width?: number;
  /** Element to focus when the dialog opens; default the first focusable control. */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
}

/**
 * A modal dialog over the whole window. Traps focus, returns it to where it was on close, closes on
 * Escape when dismissible. While it is open, `useShortcut` shortcuts do not fire.
 */
export function Dialog({ open, title, onClose, children, footer, dismissible = true, width = 440, initialFocus, className }: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = usePvId('pv-dialog-title');
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayer(open);
  useFocusTrap(panelRef, open);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const target = initialFocus?.current ?? focusableIn(panel).find((el) => !el.classList.contains('pv-dialog-close')) ?? panel;
    target.focus();
  }, [open, initialFocus]);

  if (!open) return null;
  return createPortal(
    <div
      className="pv-dialog-backdrop"
      data-pv-layer="dialog"
      onPointerDown={(e) => {
        if (dismissible && e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx('pv-dialog', className)}
        style={{ width: `min(${width}px, calc(100vw - 32px))` }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (dismissible) onCloseRef.current();
          }
        }}
      >
        <div className="pv-dialog-header">
          <h2 id={titleId} className="pv-dialog-title">
            {title}
          </h2>
          {dismissible && <IconButton icon={X} label="Close" className="pv-dialog-close" size="sm" onClick={() => onCloseRef.current()} />}
        </div>
        {children !== undefined && children !== null && <div className="pv-dialog-body">{children}</div>}
        {footer && <div className="pv-dialog-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** What will happen and what it means, in plain sentences. */
  children: ReactNode;
  /** The verb of the action, for example "Remove". */
  confirmLabel: string;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** Marks the action as destructive (red button, Cancel focused first). */
  danger?: boolean;
  /** Disables both buttons while the action runs. */
  busy?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** Asks before an action that cannot be undone. Escape and the backdrop cancel. */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = 'Cancel', danger, busy, onConfirm, onCancel }: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog
      open={open}
      title={title}
      onClose={() => {
        if (!busy) onCancel();
      }}
      initialFocus={danger ? cancelRef : confirmRef}
      width={420}
      footer={
        <>
          <Button ref={cancelRef} onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button ref={confirmRef} variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="pv-confirm-message">{children}</div>
    </Dialog>
  );
}
