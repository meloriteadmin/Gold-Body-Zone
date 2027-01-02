import { createContext, useContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Search, X } from 'lucide-react';
import { Z_INDEX } from '../../constants/zIndex.js';

export const AdminHeaderContext = createContext({
  setHeaderDescription: () => {},
  actionsSlot: null,
});

/**
 * Sets the single top-bar description line and portals page actions to the right of the header.
 */
export function AdminPageHeader({ description = '', actions = null }) {
  const { setHeaderDescription, actionsSlot } = useContext(AdminHeaderContext);

  useEffect(() => {
    setHeaderDescription(description || '');
    return () => setHeaderDescription('');
  }, [description, setHeaderDescription]);

  if (!actions || !actionsSlot) return null;
  return createPortal(actions, actionsSlot);
}

/**
 * Shared 48px search bar used across all admin pages and modals.
 */
export function AdminSearchBar({
  id,
  value,
  onChange,
  placeholder = 'Search',
  ariaLabel,
  onClear,
  maxLength = 120,
  className = '',
}) {
  return (
    <div className={`relative w-full max-w-[640px] ${className}`}>
      <Search
        className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-zinc-400"
        aria-hidden="true"
      />
      <input
        id={id}
        type="search"
        maxLength={maxLength}
        autoComplete="off"
        aria-label={ariaLabel || placeholder}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className="h-12 w-full rounded-xl border border-white/15 bg-[#171717] pr-11 pl-11 text-sm text-white placeholder:text-zinc-400 transition-colors focus:border-[#F15A24] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/40 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Neutral pill stat chip with bold tabular number.
 */
export function AdminStatChip({ value, label, accent = false, className = '' }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-[#171717] px-3 py-1.5 text-xs font-medium text-zinc-300 tabular-nums ${className}`}
    >
      <strong className={`font-bold ${accent ? 'text-[#fb784b]' : 'text-white'}`}>
        {value}
      </strong>
      <span>{label}</span>
    </span>
  );
}

const BADGE_TONES = {
  green: {
    pill: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  grey: {
    pill: 'border-white/15 bg-white/[0.06] text-zinc-300',
    dot: 'bg-zinc-400',
  },
  amber: {
    pill: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
    dot: 'bg-amber-400',
  },
  red: {
    pill: 'border-red-500/35 bg-red-500/10 text-red-200',
    dot: 'bg-red-400',
  },
};

/**
 * Consistent sentence-case status badge: small pill, coloured dot + text.
 */
export function AdminStatusBadge({ tone = 'grey', children, className = '' }) {
  const styles = BADGE_TONES[tone] || BADGE_TONES.grey;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${styles.pill} ${className}`}
    >
      <span className={`size-1.5 rounded-full ${styles.dot}`} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}

/**
 * Consistent empty state for all "no results" and "nothing yet" screens.
 */
export function AdminEmptyState({ icon: Icon, title, description, action = null, className = '' }) {
  return (
    <div
      role="status"
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#171717] px-6 py-12 text-center ${className}`}
    >
      {Icon && <Icon className="mb-3 h-8 w-8 text-zinc-500" aria-hidden="true" />}
      <p className="text-base font-semibold text-white">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-400">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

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
  children = null,
}) {
  const cancelRef = useRef(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!isOpen) return undefined;
    cancelRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape' && !busyRef.current) onCancelRef.current?.();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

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
        {children}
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
