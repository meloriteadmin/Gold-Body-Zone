import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Hash,
  Loader2,
  Search,
  Users,
  X,
} from 'lucide-react';
import { Z_INDEX } from '../../constants/zIndex.js';
import { humanizeError } from './AdminUi.jsx';
import { HighlightedText } from '../common/HighlightedText.jsx';
import { apiClient } from '../../lib/apiClient.js';
import { formatDate } from '../../utils/formatters.js';

const PANEL_PAGE_SIZE = 25;

function needsAge(competition) {
  return Boolean(competition?.ageEligibility || competition?.competitionType === 'Masters');
}

function getMetricColumns(competition) {
  const types = new Set((competition?.categories || []).map((c) => c.categoryType));
  return {
    weight: types.has('WEIGHT'),
    height: types.has('HEIGHT'),
    age: needsAge(competition),
  };
}

function formatMetricsSummary(participant, metricCols) {
  const parts = [];
  if (metricCols.weight) {
    parts.push(participant.weightKg != null ? `${participant.weightKg} kg` : '— kg');
  }
  if (metricCols.height) {
    parts.push(participant.heightCm != null ? `${participant.heightCm} cm` : '— cm');
  }
  if (metricCols.age) {
    parts.push(participant.age != null ? `Age ${participant.age}` : 'Age —');
  }
  return parts.join(' · ');
}

export function CompetitionParticipantsPanel({
  competition,
  accessToken,
  refreshKey,
  paused = false,
  onClose,
  onSelectParticipant,
}) {
  const panelRef = useRef(null);
  const bodyRef = useRef(null);
  const closeButtonRef = useRef(null);
  const openerRef = useRef(null);
  const closingRef = useRef(false);

  const [visible, setVisible] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState('ALL'); // 'ALL' | 'UNASSIGNED' | categoryId
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const query = searchInput.trim().replace(/\s+/g, ' ');
  const requestKey = JSON.stringify([competition.id, selectedFilter, query, page, refreshKey, retryTick]);

  // Reset filters when switching competition.
  useEffect(() => {
    setSelectedFilter('ALL');
    setSearchInput('');
    setPage(1);
  }, [competition.id]);

  // Reset scroll position whenever filter, search, or page changes.
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [competition.id, selectedFilter, query, page]);

  // Animate open on mount (respects prefers-reduced-motion via CSS).
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setVisible(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // Lock background page scroll while modal is open.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const requestClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      onClose();
      return;
    }
    setVisible(false);
    window.setTimeout(() => onClose(), 150);
  };

  // Focus management & Escape / Tab trap.
  useEffect(() => {
    if (paused) return undefined;
    openerRef.current = document.activeElement;
    closeButtonRef.current?.focus();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (openerRef.current && typeof openerRef.current.focus === 'function') {
        openerRef.current.focus();
      }
    };
  }, [onClose, paused]);

  useEffect(() => {
    if (!accessToken || !competition?.id) return undefined;
    let active = true;
    const delay = query ? 300 : 0;
    const timer = window.setTimeout(async () => {
      try {
        const params = {
          page,
          limit: PANEL_PAGE_SIZE,
          search: query || undefined,
        };
        if (selectedFilter === 'UNASSIGNED') {
          params.filter = 'unassigned';
        } else if (selectedFilter !== 'ALL') {
          params.categoryId = selectedFilter;
        }
        const data = await apiClient.fetchCompetitionParticipants(accessToken, competition.id, params);
        if (active) {
          setResult({ key: requestKey, ...data });
        }
      } catch (err) {
        if (active) {
          setResult({
            key: requestKey,
            error: humanizeError(err.message, 'Could not load participants.'),
          });
        }
      }
    }, delay);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accessToken, competition?.id, selectedFilter, query, page, requestKey]);

  const current = result?.key === requestKey ? result : null;
  const loading = !current;
  const compInfo = current?.competition || competition;
  const counts = current?.counts || {
    total: competition.paidCount || 0,
    assigned: competition.assignedCount || 0,
    unassigned: Math.max(0, (competition.paidCount || 0) - (competition.assignedCount || 0)),
    categories: (competition.categories || []).map((c) => ({
      id: c.id,
      name: c.name,
      count: c.paidCount || 0,
    })),
  };
  const participants = current?.participants || [];
  const pagination = current?.pagination || { page, limit: PANEL_PAGE_SIZE, total: 0, totalPages: 1 };
  const metricCols = getMetricColumns(compInfo);

  const handleFilterClick = (nextFilter) => {
    setSelectedFilter(nextFilter);
    setPage(1);
  };

  const handleSearchChange = (value) => {
    setSearchInput(value);
    setPage(1);
  };

  const rangeText =
    compInfo.trunkStart != null && compInfo.trunkEnd != null
      ? `${compInfo.trunkStart}–${compInfo.trunkEnd}`
      : 'Not set';

  return createPortal(
    <div
      className={`fixed inset-0 ${Z_INDEX.MODAL_OVERLAY} flex items-center justify-center bg-black/75 p-0 backdrop-blur-xs transition-opacity duration-150 motion-reduce:transition-none md:p-4 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${compInfo.name} participants`}
        className={`relative ${Z_INDEX.MODAL} flex h-full w-full flex-col overflow-hidden rounded-none bg-[#141414] text-white shadow-2xl transition-[opacity,transform] duration-150 motion-reduce:transform-none motion-reduce:transition-none md:h-[min(88vh,900px)] md:w-[1100px] md:max-w-[92vw] md:rounded-2xl md:border md:border-white/10 ${
          visible ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
        }`}
      >
        {/* Header */}
        <header className="shrink-0 border-b border-white/10 bg-[#1a1a1a] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
                {compInfo.name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="size-3.5 text-[#fb784b]" aria-hidden="true" />
                  {compInfo.eventDate ? formatDate(compInfo.eventDate) : 'Date not set'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Hash className="size-3.5 text-[#fb784b]" aria-hidden="true" />
                  Range: <strong className="font-mono text-white">{rangeText}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3.5 text-[#fb784b]" aria-hidden="true" />
                  <strong className="text-white">{counts.total}</strong> paid
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-300 tabular-nums">
                  {counts.assigned} assigned
                </span>
                <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-zinc-300 tabular-nums">
                  {counts.unassigned} without trunk number
                </span>
              </div>
            </div>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={requestClose}
              aria-label="Close participants panel"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          {/* Filter Pills (single scrollable row so table keeps full height) */}
          <div className="mt-3.5 flex flex-nowrap gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filter by category">
            <button
              type="button"
              onClick={() => handleFilterClick('ALL')}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors tabular-nums ${
                selectedFilter === 'ALL'
                  ? 'border-[#F15A24] bg-[#F15A24]/20 text-white'
                  : 'border-white/10 bg-[#111] text-zinc-400 hover:border-white/25 hover:text-white'
              }`}
            >
              All ({counts.total})
            </button>
            {counts.categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleFilterClick(cat.id)}
                className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors tabular-nums ${
                  selectedFilter === cat.id
                    ? 'border-[#F15A24] bg-[#F15A24]/20 text-white'
                    : 'border-white/10 bg-[#111] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                {cat.name} ({cat.count})
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleFilterClick('UNASSIGNED')}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors tabular-nums ${
                selectedFilter === 'UNASSIGNED'
                  ? 'border-[#F15A24] bg-[#F15A24]/20 text-white'
                  : 'border-white/10 bg-[#111] text-zinc-400 hover:border-white/25 hover:text-white'
              }`}
            >
              No trunk number ({counts.unassigned})
            </button>
          </div>

          {/* Search input */}
          <div className="relative mt-3">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#fb784b]"
              aria-hidden="true"
            />
            <input
              type="search"
              maxLength={120}
              autoComplete="off"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search name, phone or registration code"
              className="h-10 w-full rounded-xl border border-white/15 bg-[#111] pr-10 pl-10 text-sm text-white placeholder:text-zinc-400 focus-visible:border-[#fb784b] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                aria-label="Clear panel search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {/* Body (only scrolling area; flush on desktop so sticky header sits cleanly at top) */}
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-3 md:p-0">
          {loading && (
            <div className="flex h-full items-center justify-center p-6">
              <p role="status" className="flex items-center gap-2 text-sm text-zinc-300">
                <Loader2 className="size-5 animate-spin text-[#fb784b]" aria-hidden="true" />
                Loading participants…
              </p>
            </div>
          )}

          {current?.error && (
            <div className="flex h-full items-center justify-center p-6">
              <div role="alert" className="max-w-md rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-center text-xs text-red-200">
                {current.error}{' '}
                <button
                  type="button"
                  onClick={() => setRetryTick((v) => v + 1)}
                  className="ml-2 font-bold underline"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {current && !current.error && participants.length === 0 && (
            <div className="flex h-full items-center justify-center p-6">
              <p
                role="status"
                className="rounded-xl border border-dashed border-white/15 bg-[#1a1a1a] px-8 py-6 text-center text-sm text-zinc-400"
              >
                No participants found
              </p>
            </div>
          )}

          {current && !current.error && participants.length > 0 && (
            <div>
              {query && current.searchMeta?.fuzzyOnly && (
                <p
                  role="status"
                  className="mx-3 mt-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 md:mx-4 md:my-2"
                >
                  No exact match for &ldquo;{query}&rdquo;. Showing similar names.
                </p>
              )}

              {/* Desktop table (fixed column widths, sticky header flush to top) */}
              <div className="hidden bg-[#141414] md:block">
                <table className="w-full table-fixed text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-white/10 bg-[#111] text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                    <tr>
                      <th className="w-[116px] px-4 py-3">Trunk</th>
                      <th className="w-[26%] px-3 py-3">Name</th>
                      <th className="w-[128px] px-3 py-3">Phone</th>
                      <th className="w-[140px] px-3 py-3">Code</th>
                      <th className="px-3 py-3">Category</th>
                      {metricCols.weight && <th className="w-[84px] px-3 py-3">Weight</th>}
                      {metricCols.height && <th className="w-[84px] px-3 py-3">Height</th>}
                      {metricCols.age && <th className="w-[64px] px-3 py-3">Age</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {participants.map((p) => (
                      <tr
                        key={p.id}
                        tabIndex={0}
                        onClick={() => onSelectParticipant(p)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectParticipant(p);
                          }
                        }}
                        className="cursor-pointer transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline-none"
                      >
                        <td className="px-4 py-3 whitespace-nowrap">
                          {p.trunkNumber != null ? (
                            <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300 tabular-nums">
                              #{p.trunkNumber}
                            </span>
                          ) : (
                            <span className="text-zinc-500">Not assigned</span>
                          )}
                        </td>
                        <td className="px-3 py-3 font-semibold text-white">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate" title={p.participantName}>
                              <HighlightedText text={p.participantName} query={query} />
                            </span>
                            {p.matchMeta?.isFuzzy && (
                              <span className="shrink-0 rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200 uppercase">
                                Similar
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="truncate px-3 py-3 text-zinc-300 tabular-nums" title={p.mobileNumber}>
                          {p.mobileNumber}
                        </td>
                        <td className="truncate px-3 py-3 font-mono text-[#fb784b]" title={p.registrationCode}>
                          {p.registrationCode}
                        </td>
                        <td className="truncate px-3 py-3 text-zinc-300" title={p.category?.name || ''}>
                          {p.category?.name || '—'}
                        </td>
                        {metricCols.weight && (
                          <td className="px-3 py-3 whitespace-nowrap text-zinc-300 tabular-nums">
                            {p.weightKg != null ? `${p.weightKg} kg` : '—'}
                          </td>
                        )}
                        {metricCols.height && (
                          <td className="px-3 py-3 whitespace-nowrap text-zinc-300 tabular-nums">
                            {p.heightCm != null ? `${p.heightCm} cm` : '—'}
                          </td>
                        )}
                        {metricCols.age && (
                          <td className="px-3 py-3 whitespace-nowrap text-zinc-300 tabular-nums">
                            {p.age != null ? p.age : '—'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile compact cards */}
              <div className="space-y-2 md:hidden">
                {participants.map((p) => {
                  const summary = formatMetricsSummary(p, metricCols);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectParticipant(p)}
                      className="flex w-full items-start justify-between gap-3 rounded-xl border border-white/10 bg-[#1a1a1a] p-3 text-left transition-colors hover:border-[#fb784b]/50"
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-white">
                          <HighlightedText text={p.participantName} query={query} />
                          {p.matchMeta?.isFuzzy && (
                            <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200 uppercase">
                              Similar name
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          <span className="font-mono text-[#fb784b]">{p.registrationCode}</span>
                          {' · '}
                          {p.mobileNumber}
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-300">
                          {p.category?.name || '—'}
                          {summary ? ` · ${summary}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                          p.trunkNumber != null
                            ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-white/[0.05] text-zinc-400'
                        }`}
                      >
                        {p.trunkNumber != null ? `#${p.trunkNumber}` : 'Not assigned'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Pagination (always rendered so modal footer stays fixed at bottom) */}
        <footer className="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#1a1a1a] px-5 py-3 text-xs">
          <span className="text-zinc-400 tabular-nums">
            {current && !current.error
              ? `${pagination.total} participant${pagination.total === 1 ? '' : 's'}`
              : '—'}
          </span>
          {current && !current.error && pagination.totalPages > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((v) => Math.max(1, v - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-40"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" /> Prev
              </button>
              <span className="text-zinc-400 tabular-nums">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((v) => Math.min(pagination.totalPages, v + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-40"
              >
                Next <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </footer>
      </aside>
    </div>,
    document.body
  );
}
