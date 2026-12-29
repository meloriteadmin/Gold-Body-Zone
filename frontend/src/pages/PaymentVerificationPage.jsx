import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  AdminButton,
  AdminSkeletonCard,
  humanizeError,
} from '../components/admin/AdminUi.jsx';
import { HighlightedText } from '../components/common/HighlightedText.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDateTime, formatFee } from '../utils/formatters.js';

const ITEMS_PER_PAGE = 15;

function getTransactionLabel(registration) {
  const payment = registration?.payment;
  if (payment?.cashfreePaymentId) return payment.cashfreePaymentId;
  const isOffline =
    registration?.isManual ||
    payment?.confirmationType === 'MANUAL' ||
    Boolean(payment?.manualConfirmation);
  if (isOffline) {
    const ref = payment?.manualConfirmation?.reference;
    return ref && String(ref).trim() ? String(ref).trim() : 'Offline';
  }
  return '—';
}

function getAmountLabel(registration) {
  const amount = registration?.payment?.amount;
  if (amount === null || amount === undefined || amount === '') return '—';
  const formatted = formatFee(amount);
  return formatted === 'Not Set' ? '—' : formatted;
}

function getPaidDateLabel(registration) {
  const paidAt = registration?.payment?.paidAt;
  if (!paidAt) return '—';
  const formatted = formatDateTime(paidAt);
  return formatted === 'Not Provided' ? '—' : formatted;
}

function getMethodLabel(registration) {
  const method = registration?.paymentMethod;
  if (!method || method === 'N/A' || method === 'Pending') return '—';
  return method;
}

export function PaymentVerificationPage() {
  const { accessToken } = useAuth();
  const [input, setInput] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);

  const query = input.trim().replace(/\s+/g, ' ');
  const requestKey = JSON.stringify([query, page, revision]);

  useEffect(() => {
    if (!accessToken) return undefined;
    let active = true;
    const delay = query ? 300 : 0;
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiClient.fetchAdminRegistrations(accessToken, {
          search: query || undefined,
          page,
          limit: ITEMS_PER_PAGE,
          sort: 'paidAt',
        });
        if (active) {
          setResult({
            key: requestKey,
            registrations: data.registrations || [],
            pagination: data.pagination || { page, limit: ITEMS_PER_PAGE, total: 0, totalPages: 1 },
            searchMeta: data.searchMeta || { fuzzyOnly: false, query },
          });
        }
      } catch (error) {
        if (active) {
          setResult({
            key: requestKey,
            error: humanizeError(error.message, 'Could not load paid participants.'),
          });
        }
      }
    }, delay);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accessToken, query, page, requestKey]);

  const current = result?.key === requestKey ? result : null;
  const loading = !current;
  const registrations = current?.registrations || [];
  const searchMeta = current?.searchMeta || { fuzzyOnly: false, query };
  const pagination = current?.pagination || {
    page,
    limit: ITEMS_PER_PAGE,
    total: 0,
    totalPages: 1,
  };

  const handleSearchChange = (value) => {
    setInput(value);
    setPage(1);
  };

  return (
    <div className="mx-auto max-w-[90rem] space-y-5">
      <section className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full max-w-2xl">
            <label htmlFor="payment-verification-search" className="sr-only">
              Search paid participants
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#fb784b]"
              aria-hidden="true"
            />
            <input
              id="payment-verification-search"
              type="search"
              maxLength={120}
              autoComplete="off"
              value={input}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Name, phone, registration code, order ID, or transaction ID"
              className="h-11 w-full rounded-xl border border-white/15 bg-[#171717] pr-11 pl-10 text-sm text-white placeholder:text-zinc-400 focus-visible:border-[#fb784b] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {input && (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                aria-label="Clear payment verification search"
                className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {current && !current.error && (
            <div className="flex items-center gap-2 text-xs font-medium tabular-nums">
              <span className="rounded-full border border-white/10 bg-[#171717] px-3.5 py-2 text-zinc-300">
                <strong className="font-semibold text-white">{pagination.total}</strong>{' '}
                {query ? 'matching results' : 'paid participants'}
              </span>
            </div>
          )}
        </div>
        <p className="text-xs text-zinc-400">
          Read-only record of verified paid participants across all competitions.
        </p>
      </section>

      {loading && (
        <div aria-busy="true" aria-label="Loading paid participants" className="grid gap-3 md:grid-cols-2 lg:grid-cols-1">
          <AdminSkeletonCard rows={5} />
        </div>
      )}

      {current?.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-5 text-sm text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{current.error}</span>
          </div>
          <AdminButton variant="secondary" onClick={() => setRevision((value) => value + 1)}>
            <RefreshCw className="size-3.5" aria-hidden="true" /> Retry
          </AdminButton>
        </div>
      )}

      {current && !current.error && registrations.length === 0 && (
        <div
          role="status"
          className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#171717] px-6 py-12 text-center"
        >
          <p className="text-base font-semibold text-white">
            {query ? 'No results found' : 'No paid participants yet'}
          </p>
          <p className="mt-1.5 max-w-sm text-xs text-zinc-400">
            {query
              ? 'Try checking the spelling, or search by registration code, order ID, or transaction ID.'
              : 'Verified paid registrations will appear here automatically once payments are confirmed.'}
          </p>
          {query && (
            <AdminButton variant="secondary" onClick={() => handleSearchChange('')} className="mt-4">
              Clear search
            </AdminButton>
          )}
        </div>
      )}

      {current && !current.error && registrations.length > 0 && (
        <div className="space-y-4">
          {query && searchMeta.fuzzyOnly && (
            <p
              role="status"
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-200"
            >
              No exact match for &ldquo;{query}&rdquo;. Showing similar names.
            </p>
          )}
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#1a1a1a] lg:block">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="border-b border-white/10 bg-[#141414] text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <tr>
                  <th className="px-4 py-3.5">Participant</th>
                  <th className="px-4 py-3.5">Phone</th>
                  <th className="px-4 py-3.5">Registration Code</th>
                  <th className="px-4 py-3.5">Competition</th>
                  <th className="px-4 py-3.5">Amount</th>
                  <th className="px-4 py-3.5">Method</th>
                  <th className="px-4 py-3.5">Transaction ID</th>
                  <th className="px-4 py-3.5">Paid Date</th>
                  <th className="px-4 py-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {registrations.map((reg) => (
                  <tr key={reg.id} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5 font-semibold text-white">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>
                          {reg.participantName ? (
                            <HighlightedText text={reg.participantName} query={query} />
                          ) : (
                            '—'
                          )}
                        </span>
                        {reg.matchMeta?.isFuzzy && (
                          <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-amber-200 uppercase">
                            Similar name
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-zinc-300 tabular-nums">
                      {reg.mobileNumber || '—'}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#fb784b]">
                      {reg.registrationCode || '—'}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-200">
                      {reg.competition?.name || '—'}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-white tabular-nums">
                      {getAmountLabel(reg)}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-300">
                      {getMethodLabel(reg)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-zinc-300">
                      {getTransactionLabel(reg)}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-xs text-zinc-300">
                      {getPaidDateLabel(reg)}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge variant="paid">Paid</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="grid gap-3 md:grid-cols-2 lg:hidden">
            {registrations.map((reg) => (
              <article
                key={reg.id}
                className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 sm:p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="flex flex-wrap items-center gap-2 break-words text-base font-bold text-white">
                      <span>
                        {reg.participantName ? (
                          <HighlightedText text={reg.participantName} query={query} />
                        ) : (
                          '—'
                        )}
                      </span>
                      {reg.matchMeta?.isFuzzy && (
                        <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-amber-200 uppercase">
                          Similar name
                        </span>
                      )}
                    </h3>
                    <p className="mt-1 break-all font-mono text-xs text-[#fb784b]">
                      {reg.registrationCode || '—'}
                    </p>
                  </div>
                  <StatusBadge variant="paid">Paid</StatusBadge>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <dt className="text-zinc-400">Phone</dt>
                    <dd className="mt-0.5 text-zinc-200 tabular-nums">{reg.mobileNumber || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-400">Amount</dt>
                    <dd className="mt-0.5 font-semibold text-white tabular-nums">{getAmountLabel(reg)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-zinc-400">Competition</dt>
                    <dd className="mt-0.5 text-zinc-200">{reg.competition?.name || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-400">Method</dt>
                    <dd className="mt-0.5 text-zinc-200">{getMethodLabel(reg)}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-400">Paid Date</dt>
                    <dd className="mt-0.5 text-zinc-200">{getPaidDateLabel(reg)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-zinc-400">Transaction ID</dt>
                    <dd className="mt-0.5 break-all font-mono text-zinc-200">
                      {getTransactionLabel(reg)}
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>

          {pagination.totalPages > 1 && (
            <nav
              aria-label="Payment verification pages"
              className="flex flex-wrap items-center justify-center gap-3 pt-2"
            >
              <AdminButton
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                <ArrowLeft className="size-4" aria-hidden="true" /> Previous
              </AdminButton>
              <span className="text-xs text-zinc-400 tabular-nums">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <AdminButton
                variant="secondary"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((value) => Math.min(pagination.totalPages, value + 1))}
              >
                Next <ArrowRight className="size-4" aria-hidden="true" />
              </AdminButton>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}
