import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { Z_INDEX } from '../../constants/zIndex.js';

/**
 * Converts raw Prisma / PostgreSQL / network error strings into plain language.
 */
export function humanizeError(raw, fallback = 'Something went wrong. Please try again.') {
  const msg = String(raw || '').trim();
  if (!msg) return fallback;
  if (/prisma\.|invocation:|does not exist in the current database|P20\d\d|ECONNREFUSED|syntax error at or near|violates .* constraint/i.test(msg)) {
    return fallback;
  }
  return msg;
}

const BUTTON_VARIANTS = {
  primary:
    'bg-gradient-to-r from-[#F15A24] to-[#E94B16] text-white shadow-lg shadow-[#F15A24]/20 hover:brightness-110',
  secondary:
    'border border-white/15 bg-[#222222] text-white hover:border-[#F15A24]/60 hover:bg-white/10',
  ghost:
    'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
  danger:
    'border border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25',
};

export function AdminButton({
  variant = 'primary',
  className = '',
  type = 'button',
  children,
  ...props
}) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function AdminSkeletonCard({ rows = 2, className = '' }) {
  return (
    <div
      aria-busy="true"
      className={`rounded-2xl border border-white/[0.08] bg-[#1a1a1a] p-5 ${className}`}
    >
      <div className="h-5 w-40 animate-pulse rounded bg-white/10" />
      <div className="mt-3 h-3.5 w-28 animate-pulse rounded bg-white/[0.07]" />
      <div className="mt-5 space-y-2.5">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-9 w-full animate-pulse rounded-lg bg-white/[0.07]" />
        ))}
      </div>
    </div>
  );
}

export function AdminToast({ message, tone = 'success', onClose }) {
  if (!message) return null;
  const isError = tone === 'error';
  return createPortal(
    <div
      role={isError ? 'alert' : 'status'}
      className={`fixed right-4 bottom-4 ${Z_INDEX.TOAST} flex max-w-sm items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-md ${
        isError
          ? 'border-red-500/40 bg-[#1a1212]/95 text-red-200'
          : 'border-emerald-500/40 bg-[#121a16]/95 text-emerald-200'
      }`}
    >
      {isError ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
      )}
      <span className="flex-1 leading-relaxed">{message}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss notification"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>,
    document.body
  );
}

export function AdminConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) {
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    cancelRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onCancel?.();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="admin-confirm-title"
      className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel?.();
      }}
    >
      <div className={`relative ${Z_INDEX.NESTED_MODAL} w-full max-w-md rounded-2xl border border-white/10 bg-[#171717] p-6 text-white shadow-2xl`}>
        <h3 id="admin-confirm-title" className="font-display text-2xl font-bold tracking-wide text-white uppercase">
          {title}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-zinc-300">{message}</p>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <AdminButton
            ref={cancelRef}
            variant="secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </AdminButton>
          <AdminButton
            variant={tone === 'danger' ? 'danger' : 'primary'}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? 'Working…' : confirmLabel}
          </AdminButton>
        </div>
      </div>
    </div>,
    document.body
  );
}
