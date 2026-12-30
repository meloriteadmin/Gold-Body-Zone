import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Users,
  X,
} from 'lucide-react';
import { Z_INDEX } from '../constants/zIndex.js';
import {
  AdminButton,
  AdminConfirmDialog,
  AdminSkeletonCard,
  AdminToast,
  humanizeError,
} from '../components/admin/AdminUi.jsx';
import { CompetitionParticipantsPanel } from '../components/admin/CompetitionParticipantsPanel.jsx';
import { HighlightedText } from '../components/common/HighlightedText.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate, formatFee } from '../utils/formatters.js';

const TRUNK_MIN = 1;
const TRUNK_MAX = 99999;

function toInputValue(value) {
  return value === null || value === undefined ? '' : String(value);
}

function buildDraft(competition) {
  return {
    start: toInputValue(competition.trunkStart),
    end: toInputValue(competition.trunkEnd),
    categories: Object.fromEntries(
      (competition.categories || []).map((cat) => [
        cat.id,
        {
          start: toInputValue(cat.trunkStart),
          end: toInputValue(cat.trunkEnd),
        },
      ])
    ),
  };
}

function hasSavedRange(competition) {
  if (competition.trunkStart != null && competition.trunkEnd != null) return true;
  return (competition.categories || []).some((c) => c.trunkStart != null && c.trunkEnd != null);
}

function parseDraftRange(rawStart, rawEnd, label) {
  const s = String(rawStart ?? '').trim();
  const e = String(rawEnd ?? '').trim();
  if (!s && !e) return { valid: true, start: null, end: null, size: null };
  if (!s || !e) {
    return { valid: false, error: `${label}: enter both From and To values, or leave both empty.` };
  }
  if (!/^\d+$/.test(s) || !/^\d+$/.test(e)) {
    return { valid: false, error: `${label}: enter whole numbers only (minimum ${TRUNK_MIN}).` };
  }
  const start = Number(s);
  const end = Number(e);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < TRUNK_MIN || end < TRUNK_MIN) {
    return { valid: false, error: `${label}: minimum trunk number is ${TRUNK_MIN}.` };
  }
  if (end > TRUNK_MAX) {
    return { valid: false, error: `${label}: maximum trunk number is ${TRUNK_MAX}.` };
  }
  if (start > end) {
    return { valid: false, error: `${label}: From (${start}) cannot be greater than To (${end}).` };
  }
  return { valid: true, start, end, size: end - start + 1 };
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart <= bEnd && aEnd >= bStart;
}

function validateCard(competition, draft, allCompetitions, allDrafts) {
  const errors = [];
  const main = parseDraftRange(draft.start, draft.end, competition.name);
  if (!main.valid) errors.push(main.error);

  if (main.valid && main.start !== null) {
    for (const other of allCompetitions) {
      if (other.id === competition.id) continue;
      const otherDraft = allDrafts[other.id];
      const otherParsed = otherDraft
        ? parseDraftRange(otherDraft.start, otherDraft.end, other.name)
        : { valid: true, start: other.trunkStart, end: other.trunkEnd };
      if (otherParsed.valid && otherParsed.start !== null) {
        if (rangesOverlap(main.start, main.end, otherParsed.start, otherParsed.end)) {
          errors.push(
            `${main.start}-${main.end} overlaps with ${other.name} (${otherParsed.start}-${otherParsed.end})`
          );
        }
      }
    }
  }

  const parsedCategories = [];
  let allocatedCount = 0;

  for (const cat of competition.categories || []) {
    const catDraft = draft.categories[cat.id] || { start: '', end: '' };
    const parsed = parseDraftRange(catDraft.start, catDraft.end, cat.name);
    if (!parsed.valid) {
      errors.push(parsed.error);
      parsedCategories.push({ cat, parsed: null });
      continue;
    }
    if (parsed.start !== null) {
      allocatedCount += parsed.size;
      if (main.valid && main.start === null) {
        errors.push(`Set a trunk number range for ${competition.name} before setting category ranges.`);
      } else if (main.valid && main.start !== null) {
        if (parsed.start < main.start || parsed.end > main.end) {
          errors.push(
            `${cat.name} (${parsed.start}-${parsed.end}) must be inside ${competition.name} (${main.start}-${main.end}).`
          );
        }
      }
    }
    parsedCategories.push({ cat, parsed });
  }

  const setCats = parsedCategories.filter((item) => item.parsed?.start !== null && item.parsed !== null);
  for (let i = 0; i < setCats.length; i++) {
    for (let j = i + 1; j < setCats.length; j++) {
      const a = setCats[i];
      const b = setCats[j];
      if (rangesOverlap(a.parsed.start, a.parsed.end, b.parsed.start, b.parsed.end)) {
        errors.push(
          `${b.parsed.start}-${b.parsed.end} overlaps with ${a.cat.name} (${a.parsed.start}-${a.parsed.end})`
        );
      }
    }
  }

  const warnings = [];
  if (main.valid && main.size !== null && main.size < competition.paidCount) {
    warnings.push(`${competition.name}: ${main.size} numbers for ${competition.paidCount} paid.`);
  }
  for (const item of parsedCategories) {
    if (item.parsed?.size != null && item.parsed.size < item.cat.paidCount) {
      warnings.push(`${item.cat.name}: ${item.parsed.size} numbers for ${item.cat.paidCount} paid.`);
    }
  }

  return {
    main,
    parsedCategories,
    allocatedCount,
    unallocatedCount: main.valid && main.size !== null ? main.size - allocatedCount : null,
    errors: [...new Set(errors)],
    warnings,
  };
}

function isDraftDirty(competition, draft) {
  if (!draft) return false;
  if (draft.start !== toInputValue(competition.trunkStart)) return true;
  if (draft.end !== toInputValue(competition.trunkEnd)) return true;
  for (const cat of competition.categories || []) {
    const c = draft.categories[cat.id];
    if (!c) continue;
    if (c.start !== toInputValue(cat.trunkStart)) return true;
    if (c.end !== toInputValue(cat.trunkEnd)) return true;
  }
  return false;
}

function needsAgeField(competition) {
  return Boolean(competition?.ageEligibility || competition?.competitionType === 'Masters');
}

function getCardStatus(competition) {
  const hasMain = competition.trunkStart != null && competition.trunkEnd != null;
  if (!hasMain) return { label: 'Not set up', className: 'border-white/15 bg-white/[0.06] text-zinc-300' };
  const rangeSize = competition.trunkEnd - competition.trunkStart + 1;
  const assigned = competition.assignedCount || 0;
  if (assigned >= rangeSize || competition.capacityWarning) {
    return { label: 'Range full', className: 'border-amber-500/40 bg-amber-500/15 text-amber-200' };
  }
  return { label: 'Ready', className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' };
}

function getSaveDisabledReason(draft, analysis, dirty) {
  if (!dirty) return 'Make a change to save';
  const s = String(draft.start ?? '').trim();
  const e = String(draft.end ?? '').trim();
  if ((s && !e) || (!s && e)) return 'Enter both From and To';
  if (analysis.errors.length > 0) return analysis.errors[0];
  return '';
}

function sortByEventDate(list) {
  return [...list].sort((a, b) => {
    const aTime = a.eventDate ? new Date(a.eventDate).getTime() : Number.POSITIVE_INFINITY;
    const bTime = b.eventDate ? new Date(b.eventDate).getTime() : Number.POSITIVE_INFINITY;
    if (Number.isNaN(aTime) && Number.isNaN(bTime)) return (a.name || '').localeCompare(b.name || '');
    if (Number.isNaN(aTime)) return 1;
    if (Number.isNaN(bTime)) return -1;
    if (aTime !== bTime) return aTime - bTime;
    return (a.name || '').localeCompare(b.name || '');
  });
}

function CardsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading competitions">
      <div className="flex gap-3 overflow-hidden">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="w-[260px] shrink-0 rounded-xl border border-white/10 bg-[#1a1a1a] p-3.5">
            <div className="h-4 w-36 animate-pulse rounded bg-white/10" />
            <div className="mt-2.5 h-3 w-28 animate-pulse rounded bg-white/[0.07]" />
            <div className="mt-4 h-5 w-16 animate-pulse rounded bg-white/10" />
            <div className="mt-2 h-1.5 w-full animate-pulse rounded-full bg-white/[0.07]" />
          </div>
        ))}
      </div>
      <AdminSkeletonCard rows={4} />
    </div>
  );
}

function CompetitionStrip({ competitions, selectedId, onSelect }) {
  const scrollRef = useRef(null);
  const cardRefs = useRef(new Map());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    window.addEventListener('resize', updateScrollState);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [competitions, updateScrollState]);

  useEffect(() => {
    const node = cardRefs.current.get(selectedId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [selectedId]);

  const scrollByAmount = (direction) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 280, behavior: 'smooth' });
  };

  const handleKeyDown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const idx = competitions.findIndex((c) => c.id === selectedId);
    if (idx === -1) return;
    const nextIdx =
      e.key === 'ArrowRight'
        ? Math.min(competitions.length - 1, idx + 1)
        : Math.max(0, idx - 1);
    const next = competitions[nextIdx];
    if (next && next.id !== selectedId) {
      onSelect(next.id);
      cardRefs.current.get(next.id)?.focus();
    }
  };

  return (
    <div className="relative">
      {canScrollLeft && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-[#101010] to-transparent"
          />
          <button
            type="button"
            aria-label="Scroll competitions left"
            onClick={() => scrollByAmount(-1)}
            className="absolute top-1/2 left-1 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#171717]/95 text-white shadow-lg transition-colors hover:border-[#F15A24] hover:text-[#fb784b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 sm:flex"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </>
      )}

      <div
        ref={scrollRef}
        role="tablist"
        aria-label="Active competitions"
        onScroll={updateScrollState}
        onKeyDown={handleKeyDown}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {competitions.map((comp) => {
          const isSelected = comp.id === selectedId;
          const badge = getCardStatus(comp);
          const hasRange = comp.trunkStart != null && comp.trunkEnd != null;
          const rangeSize = hasRange ? comp.trunkEnd - comp.trunkStart + 1 : null;
          const assigned = comp.assignedCount || 0;
          const denom = rangeSize ?? comp.paidCount ?? 0;
          const pct = denom > 0 ? Math.min(100, Math.round((assigned / denom) * 100)) : 0;
          const isFull = badge.label === 'Range full';

          return (
            <button
              key={comp.id}
              ref={(node) => {
                if (node) cardRefs.current.set(comp.id, node);
                else cardRefs.current.delete(comp.id);
              }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelect(comp.id)}
              className={`flex w-[260px] shrink-0 snap-start flex-col rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 ${
                isSelected
                  ? 'border-[#F15A24] bg-[#F15A24]/10 shadow-md shadow-[#F15A24]/10'
                  : 'border-white/10 bg-[#1a1a1a] hover:border-white/25 hover:bg-[#222222]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="truncate font-display text-lg leading-tight font-bold tracking-wide text-white uppercase">
                  {comp.name}
                </span>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                  {badge.label}
                </span>
              </div>

              <div className="mt-1.5 flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1 truncate">
                  <CalendarDays className="size-3 shrink-0 text-[#fb784b]" aria-hidden="true" />
                  {comp.eventDate ? formatDate(comp.eventDate) : 'Date not set'}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                  <Users className="size-3 text-[#fb784b]" aria-hidden="true" />
                  {comp.paidCount} paid
                </span>
              </div>

              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className={`font-display text-lg leading-none font-extrabold tabular-nums ${hasRange ? 'text-white' : 'text-zinc-400'}`}>
                  {hasRange ? `${comp.trunkStart} – ${comp.trunkEnd}` : 'No range'}
                </span>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {assigned} / {denom} assigned
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all ${isFull ? 'bg-amber-400' : 'bg-[#F15A24]'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>

      {canScrollRight && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-[#101010] to-transparent"
          />
          <button
            type="button"
            aria-label="Scroll competitions right"
            onClick={() => scrollByAmount(1)}
            className="absolute top-1/2 right-1 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#171717]/95 text-white shadow-lg transition-colors hover:border-[#F15A24] hover:text-[#fb784b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 sm:flex"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}

function CompetitionRangeCard({
  competition,
  draft,
  isEditing,
  allCompetitions,
  allDrafts,
  saving,
  status,
  onStartEdit,
  onCancelEdit,
  onOpenParticipants,
  onChangeMain,
  onChangeCategory,
  onSave,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const dirty = useMemo(() => isDraftDirty(competition, draft), [competition, draft]);
  const analysis = useMemo(
    () => validateCard(competition, draft, allCompetitions, allDrafts),
    [competition, draft, allCompetitions, allDrafts]
  );

  const hasCategories = (competition.categories || []).length > 0;
  const saved = hasSavedRange(competition);
  const canOpenPanel = !(isEditing && dirty);
  const badge = getCardStatus(competition);
  const saveReason = getSaveDisabledReason(draft, analysis, dirty);

  const mainSize = analysis.main.valid && analysis.main.size != null ? analysis.main.size : null;
  const allocatedPct =
    mainSize && mainSize > 0
      ? Math.min(100, Math.round((analysis.allocatedCount / mainSize) * 100))
      : 0;
  const unallocated =
    mainSize != null ? Math.max(0, mainSize - analysis.allocatedCount) : null;

  return (
    <article className="flex h-full min-w-0 flex-col rounded-xl border border-white/10 bg-[#1a1a1a] p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
        <div
          role={canOpenPanel ? 'button' : undefined}
          tabIndex={canOpenPanel ? 0 : undefined}
          onClick={() => {
            if (canOpenPanel) onOpenParticipants();
          }}
          onKeyDown={(e) => {
            if (canOpenPanel && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onOpenParticipants();
            }
          }}
          className={`min-w-0 flex-1 ${canOpenPanel ? 'cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-[#fb784b]' : 'cursor-default'}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`font-display text-xl leading-none font-bold tracking-wide text-white uppercase ${canOpenPanel ? 'transition-colors hover:text-[#fb784b]' : ''}`}>
              {competition.name}
            </h3>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
              {badge.label}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3 text-[#fb784b]" aria-hidden="true" />
              {competition.eventDate ? formatDate(competition.eventDate) : 'Date not set'}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Users className="size-3 text-[#fb784b]" aria-hidden="true" />
              {competition.paidCount} paid
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {saved && (
            <AdminButton
              variant="secondary"
              disabled={!canOpenPanel}
              title={!canOpenPanel ? 'Save or cancel your changes before viewing participants.' : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (canOpenPanel) onOpenParticipants();
              }}
              className="px-3.5"
            >
              View participants
            </AdminButton>
          )}
          {!isEditing && (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-label={`More actions for ${competition.name}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((prev) => !prev);
                }}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] text-zinc-200 transition-colors hover:border-[#fb784b]/60 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1.5 w-48 overflow-hidden rounded-xl border border-white/15 bg-[#161616] p-1 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen(false);
                      onStartEdit();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
                  >
                    <Pencil className="size-3.5 text-[#fb784b]" aria-hidden="true" />
                    {saved ? 'Edit ranges' : 'Set up range'}
                  </button>
                  {!saved && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canOpenPanel}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpen(false);
                        if (canOpenPanel) onOpenParticipants();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Users className="size-3.5 text-[#fb784b]" aria-hidden="true" />
                      View participants
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Empty state for competitions without any range set yet */}
      {!isEditing && !saved ? (
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <p className="text-sm font-semibold text-white">No range set yet</p>
          <p className="mt-1 max-w-xs text-xs text-zinc-400">
            Set a trunk number range to start numbering paid participants in this competition.
          </p>
          <AdminButton onClick={onStartEdit} className="mt-4 px-5">
            Set up range
          </AdminButton>
        </div>
      ) : (
        <div className="flex flex-1 flex-col pt-3">
          {isEditing ? (
            <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#141414] px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300">Trunk range</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`${competition.name} From`}
                    value={draft.start}
                    onChange={(e) => onChangeMain('start', e.target.value)}
                    placeholder="From"
                    className="h-11 w-24 rounded-lg border border-white/15 bg-[#0f0f0f] px-2.5 text-center text-xs text-white placeholder:text-zinc-500 focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                  />
                  <span className="text-xs text-zinc-500">to</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`${competition.name} To`}
                    value={draft.end}
                    onChange={(e) => onChangeMain('end', e.target.value)}
                    placeholder="To"
                    className="h-11 w-24 rounded-lg border border-white/15 bg-[#0f0f0f] px-2.5 text-center text-xs text-white placeholder:text-zinc-500 focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                  />
                </div>
              </div>
              {mainSize != null && (
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  {hasCategories
                    ? `${analysis.allocatedCount} of ${mainSize} allocated · ${unallocated} unallocated`
                    : `${mainSize} numbers in range`}
                </p>
              )}
            </div>
          ) : (
            <div className="pb-3">
              <p className="font-display text-2xl leading-none font-extrabold tracking-tight text-white tabular-nums">
                {competition.trunkStart} – {competition.trunkEnd}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#F15A24]"
                  style={{ width: `${hasCategories ? allocatedPct : 100}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-400 tabular-nums">
                {hasCategories
                  ? `${analysis.allocatedCount} of ${mainSize} allocated · ${unallocated} unallocated`
                  : `${mainSize} numbers in range · ${competition.assignedCount || 0} assigned`}
              </p>
            </div>
          )}

          {hasCategories && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-white/[0.08]">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-[#141414] text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  <tr>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-center">Range</th>
                    <th className="w-[220px] px-4 py-3">Assigned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {analysis.parsedCategories.map(({ cat, parsed }) => {
                    const catDraft = draft.categories[cat.id] || { start: '', end: '' };
                    const size = parsed?.valid && parsed.size != null ? parsed.size : null;
                    const assigned = cat.assignedCount || 0;
                    const overCapacity = size != null && cat.paidCount > size;
                    const assignPct = size && size > 0 ? Math.min(100, Math.round((assigned / size) * 100)) : 0;

                    return (
                      <tr
                        key={cat.id}
                        className={`transition-colors ${
                          overCapacity ? 'bg-amber-500/10' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="px-4 py-3 font-semibold text-white">
                          {cat.name}
                          {overCapacity && (
                            <span className="ml-2 rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                              Over capacity
                            </span>
                          )}
                        </td>
                        <td className={`px-4 py-3 text-right tabular-nums ${overCapacity ? 'font-semibold text-amber-300' : 'text-zinc-300'}`}>
                          {cat.paidCount} paid
                        </td>
                        <td className="px-4 py-3 text-center">
                          {isEditing ? (
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`${cat.name} From`}
                                value={catDraft.start}
                                onChange={(e) => onChangeCategory(cat.id, 'start', e.target.value)}
                                placeholder="From"
                                className="h-11 w-20 rounded-lg border border-white/15 bg-[#0f0f0f] px-2 text-center text-xs text-white placeholder:text-zinc-500 focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                              />
                              <span className="text-zinc-500">–</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`${cat.name} To`}
                                value={catDraft.end}
                                onChange={(e) => onChangeCategory(cat.id, 'end', e.target.value)}
                                placeholder="To"
                                className="h-11 w-20 rounded-lg border border-white/15 bg-[#0f0f0f] px-2 text-center text-xs text-white placeholder:text-zinc-500 focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                              />
                            </div>
                          ) : (
                            <span className="font-mono text-xs font-semibold text-zinc-200 tabular-nums">
                              {cat.trunkStart != null && cat.trunkEnd != null
                                ? `${cat.trunkStart} – ${cat.trunkEnd}`
                                : '—'}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {size != null ? (
                            <div className="flex items-center gap-3">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                                <div
                                  className={`h-full rounded-full ${overCapacity ? 'bg-amber-400' : 'bg-[#F15A24]'}`}
                                  style={{ width: `${assignPct}%` }}
                                />
                              </div>
                              <span className="shrink-0 text-[11px] text-zinc-300 tabular-nums">
                                {assigned} / {size} assigned
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-zinc-500">Not set</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {isEditing && analysis.warnings.length > 0 && (
        <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{analysis.warnings.join(' · ')}</span>
        </div>
      )}

      {isEditing && analysis.errors.length > 0 && (
        <div role="alert" className="mt-2.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
          <ul className="list-disc space-y-0.5 pl-4">
            {analysis.errors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {status?.error && (
        <div role="alert" className="mt-2.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
          {status.error}
        </div>
      )}
      {status?.success && (
        <div role="status" className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          {status.success}
        </div>
      )}

      {isEditing && (
        <div className="mt-3 flex flex-col items-end gap-1.5 border-t border-white/[0.08] pt-3">
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <AdminButton variant="secondary" disabled={saving} onClick={onCancelEdit}>
              Cancel
            </AdminButton>
            <AdminButton disabled={saving || Boolean(saveReason)} onClick={onSave}>
              {saving ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                <>
                  <Save className="size-3.5" aria-hidden="true" />
                  Save
                </>
              )}
            </AdminButton>
          </div>
          {!saving && saveReason && (
            <p className="text-[11px] text-zinc-400">{saveReason}</p>
          )}
        </div>
      )}
    </article>
  );
}

function AssignParticipantModal({
  participant,
  competitions,
  accessToken,
  onClose,
  onSaved,
}) {
  const [competitionId, setCompetitionId] = useState(participant.competitionId);
  const [categoryId, setCategoryId] = useState(participant.categoryId);
  const [trunkNumber, setTrunkNumber] = useState(
    participant.trunkNumber != null ? String(participant.trunkNumber) : ''
  );
  const [age, setAge] = useState(participant.age != null ? String(participant.age) : '');
  const [weightKg, setWeightKg] = useState(
    participant.weightKg != null ? String(participant.weightKg) : ''
  );
  const [heightCm, setHeightCm] = useState(
    participant.heightCm != null ? String(participant.heightCm) : ''
  );
  const [suggestion, setSuggestion] = useState(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmNoTrunk, setConfirmNoTrunk] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const trunkInputRef = useRef(null);

  const initialTrunk = participant.trunkNumber != null ? String(participant.trunkNumber) : '';
  const initialAge = participant.age != null ? String(participant.age) : '';
  const initialWeight = participant.weightKg != null ? String(participant.weightKg) : '';
  const initialHeight = participant.heightCm != null ? String(participant.heightCm) : '';

  const isDirty =
    competitionId !== participant.competitionId ||
    categoryId !== participant.categoryId ||
    trunkNumber !== initialTrunk ||
    age !== initialAge ||
    weightKg !== initialWeight ||
    heightCm !== initialHeight;

  const requestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [saving, isDirty, onClose]);

  useEffect(() => {
    if (participant.trunkNumber == null) {
      trunkInputRef.current?.focus();
    }
  }, [participant.trunkNumber]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape' && !confirmDiscard) {
        requestClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [confirmDiscard, requestClose]);

  const sourceComp = competitions.find((c) => c.id === participant.competitionId);
  const selectedComp = competitions.find((c) => c.id === competitionId) || participant.competition;
  const categories = selectedComp?.categories || [];
  const selectedCat = categories.find((c) => c.id === categoryId) || null;
  const moving = competitionId !== participant.competitionId || categoryId !== participant.categoryId;

  const sourceFee = sourceComp?.registrationFee ?? participant.competition?.registrationFee ?? null;

  useEffect(() => {
    if (!accessToken || !competitionId || !categoryId) return undefined;
    let active = true;
    setLoadingSuggestion(true);
    apiClient
      .fetchNextFreeTrunkNumber(accessToken, competitionId, categoryId)
      .then((res) => {
        if (!active) return;
        setSuggestion(res);
      })
      .catch(() => {
        if (active) setSuggestion(null);
      })
      .finally(() => {
        if (active) setLoadingSuggestion(false);
      });
    return () => {
      active = false;
    };
  }, [accessToken, competitionId, categoryId, moving, participant.trunkNumber]);

  const handleCompetitionChange = (nextCompId) => {
    const nextComp = competitions.find((c) => c.id === nextCompId);
    if (!nextComp) return;
    if (nextComp.id !== participant.competitionId && nextComp.registrationFee !== sourceFee) {
      setError('Fee differs. Change not allowed here.');
      return;
    }
    setError('');
    setCompetitionId(nextCompId);
    const firstCat = nextComp.categories?.[0];
    setCategoryId(firstCat?.id || '');
    setTrunkNumber('');
  };

  const handleCategoryChange = (nextCatId) => {
    setError('');
    setCategoryId(nextCatId);
    setTrunkNumber('');
  };

  const showWeight = selectedCat?.categoryType === 'WEIGHT';
  const showHeight = selectedCat?.categoryType === 'HEIGHT';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (trunkNumber.trim() === '' && !confirmNoTrunk) {
      setError('');
      setConfirmNoTrunk(true);
      return;
    }
    setSaving(true);
    setError('');
    setConfirmNoTrunk(false);
    try {
      const res = await apiClient.assignParticipantTrunk(accessToken, participant.id, {
        competitionId,
        categoryId,
        trunkNumber: trunkNumber.trim() === '' ? null : trunkNumber.trim(),
        age,
        weightKg: showWeight ? weightKg : undefined,
        heightCm: showHeight ? heightCm : undefined,
      });
      onSaved(res.participant, res.message);
    } catch (err) {
      setError(humanizeError(err.message, 'Could not save trunk assignment.'));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <>
      <div
        className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs`}
        role="dialog"
        aria-modal="true"
        aria-label={`Assign trunk number for ${participant.participantName}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose();
        }}
      >
        <div className={`relative ${Z_INDEX.NESTED_MODAL} max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#1a1a1a] p-5 text-white shadow-2xl`}>
          <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
            <div>
              <h3 className="font-display text-2xl font-bold text-white uppercase">
                {participant.participantName}
              </h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                <span className="font-mono text-[#fb784b]">{participant.registrationCode}</span>
                {' · '}
                {participant.mobileNumber}
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close modal"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-sm">
            {/* Competition selector */}
            <label className="block">
              <span className="text-xs font-semibold text-zinc-300">Competition</span>
              <select
                value={competitionId}
                onChange={(e) => handleCompetitionChange(e.target.value)}
                className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none"
              >
                {competitions.map((comp) => {
                  const sameFee = comp.id === participant.competitionId || comp.registrationFee === sourceFee;
                  const feeText = comp.registrationFee != null ? formatFee(comp.registrationFee) : 'No fee';
                  return (
                    <option key={comp.id} value={comp.id}>
                      {comp.name} ({feeText}){sameFee ? '' : ' — Fee differs. Change not allowed here.'}
                    </option>
                  );
                })}
              </select>
            </label>

            {/* Category selector */}
            <label className="block">
              <span className="text-xs font-semibold text-zinc-300">Category</span>
              <select
                value={categoryId}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                    {cat.trunkStart != null && cat.trunkEnd != null
                      ? ` (${cat.trunkStart}–${cat.trunkEnd})`
                      : ' (no range)'}
                  </option>
                ))}
              </select>
            </label>

            {/* Eligibility fields */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {showWeight && (
                <label className="block">
                  <span className="text-xs font-semibold text-zinc-300">Weight (kg)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                  />
                </label>
              )}
              {showHeight && (
                <label className="block">
                  <span className="text-xs font-semibold text-zinc-300">Height (cm)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={heightCm}
                    onChange={(e) => setHeightCm(e.target.value)}
                    className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                  />
                </label>
              )}
              <label className="block">
                <span className="text-xs font-semibold text-zinc-300">Age</span>
                <input
                  type="number"
                  step="1"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
                />
              </label>
            </div>

            {/* Trunk number */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="modal-trunk-number" className="text-xs font-semibold text-zinc-300">
                  Trunk number
                </label>
                {loadingSuggestion ? (
                  <span className="text-[11px] text-zinc-400">Checking next free…</span>
                ) : suggestion?.nextNumber != null ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTrunkNumber(String(suggestion.nextNumber));
                      if (confirmNoTrunk) setConfirmNoTrunk(false);
                      trunkInputRef.current?.focus();
                    }}
                    className="rounded-full border border-[#F15A24]/45 bg-[#F15A24]/15 px-2.5 py-1 text-[11px] font-semibold text-[#fb9f7e] transition-colors hover:bg-[#F15A24]/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 tabular-nums"
                  >
                    Use #{suggestion.nextNumber}
                  </button>
                ) : suggestion?.reason ? (
                  <span className="text-[11px] text-zinc-400">{suggestion.reason}</span>
                ) : null}
              </div>
              <input
                ref={trunkInputRef}
                id="modal-trunk-number"
                type="text"
                inputMode="numeric"
                value={trunkNumber}
                onChange={(e) => {
                  setTrunkNumber(e.target.value);
                  if (confirmNoTrunk) setConfirmNoTrunk(false);
                }}
                placeholder="Enter trunk number"
                className="mt-1.5 h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 font-mono text-sm text-white focus-visible:border-[#fb784b] focus-visible:outline-none tabular-nums"
              />
              {moving && participant.trunkNumber != null && (
                <p className="mt-1 text-[11px] text-amber-300">
                  Moving clears previous trunk #{participant.trunkNumber}.
                </p>
              )}
            </div>

            {confirmNoTrunk && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>No trunk number is assigned. Click <strong>Save anyway</strong> to save without one.</span>
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-3">
              <AdminButton variant="secondary" onClick={requestClose} disabled={saving}>
                Cancel
              </AdminButton>
              <AdminButton type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Save className="size-3.5" aria-hidden="true" />
                    {confirmNoTrunk ? 'Save anyway' : 'Save'}
                  </>
                )}
              </AdminButton>
            </div>
          </form>
        </div>
      </div>

      <AdminConfirmDialog
        isOpen={confirmDiscard}
        title="Discard changes?"
        message="You have unsaved changes for this participant. Leaving now will discard them."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>,
    document.body
  );
}

export function AssignTrunkNumberPage() {
  const { accessToken } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCompetitionId = searchParams.get('competition') || '';

  const [competitions, setCompetitions] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [editingById, setEditingById] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingById, setSavingById] = useState({});
  const [statusById, setStatusById] = useState({});
  const [notice, setNotice] = useState('');
  const [pendingSelectId, setPendingSelectId] = useState(null);

  // Participant search state
  const [searchInput, setSearchInput] = useState('');
  const [searchState, setSearchState] = useState(null);
  const [searchRetryKey, setSearchRetryKey] = useState(0);
  const [selectedParticipant, setSelectedParticipant] = useState(null);
  const [panelCompetitionId, setPanelCompetitionId] = useState(null);
  const [panelRefreshKey, setPanelRefreshKey] = useState(0);

  const query = searchInput.trim().replace(/\s+/g, ' ');

  const selectCompetitionInUrl = useCallback(
    (id, { replace = false } = {}) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set('competition', id);
          else next.delete('competition');
          return next;
        },
        { replace }
      );
    },
    [setSearchParams]
  );

  const loadRanges = useCallback(async ({ silent = false } = {}) => {
    if (!accessToken) return;
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const data = await apiClient.fetchTrunkRanges(accessToken);
      const list = sortByEventDate(data.competitions || []);
      setCompetitions(list);
      setDrafts(Object.fromEntries(list.map((comp) => [comp.id, buildDraft(comp)])));
      if (!silent) {
        setEditingById(
          Object.fromEntries(list.map((comp) => [comp.id, !hasSavedRange(comp)]))
        );
      }
    } catch (err) {
      if (!silent) {
        setLoadError(humanizeError(err.message, 'Could not load active competition trunk ranges.'));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    loadRanges();
  }, [loadRanges]);

  // Select default competition once loaded if URL param is missing or invalid
  useEffect(() => {
    if (loading || competitions.length === 0) return;
    if (urlCompetitionId && competitions.some((c) => c.id === urlCompetitionId)) return;
    const firstUnconfigured = competitions.find((c) => !hasSavedRange(c));
    const defaultComp = firstUnconfigured || competitions[0];
    if (defaultComp) {
      selectCompetitionInUrl(defaultComp.id, { replace: true });
    }
  }, [loading, competitions, urlCompetitionId, selectCompetitionInUrl]);

  const selectedCompetition = useMemo(() => {
    if (competitions.length === 0) return null;
    return competitions.find((c) => c.id === urlCompetitionId) || competitions[0];
  }, [competitions, urlCompetitionId]);

  const requestSelectCompetition = useCallback(
    (nextId) => {
      if (!nextId || nextId === selectedCompetition?.id) return;
      const current = selectedCompetition;
      if (
        current &&
        editingById[current.id] &&
        isDraftDirty(current, drafts[current.id])
      ) {
        setPendingSelectId(nextId);
        return;
      }
      selectCompetitionInUrl(nextId);
    },
    [selectedCompetition, editingById, drafts, selectCompetitionInUrl]
  );

  const confirmDiscardAndSwitch = () => {
    if (selectedCompetition) {
      setDrafts((prev) => ({ ...prev, [selectedCompetition.id]: buildDraft(selectedCompetition) }));
      setStatusById((prev) => ({ ...prev, [selectedCompetition.id]: null }));
      setEditingById((prev) => ({
        ...prev,
        [selectedCompetition.id]: !hasSavedRange(selectedCompetition),
      }));
    }
    const nextId = pendingSelectId;
    setPendingSelectId(null);
    if (nextId) selectCompetitionInUrl(nextId);
  };

  useEffect(() => {
    if (!accessToken || !query) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiClient.searchTrunkParticipants(accessToken, query);
        if (active) {
          setSearchState({
            query,
            participants: data.participants || [],
            searchMeta: data.searchMeta || { fuzzyOnly: false, query },
          });
        }
      } catch (err) {
        if (active) {
          setSearchState({
            query,
            error: humanizeError(err.message, 'Could not search participants.'),
          });
        }
      }
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accessToken, query, searchRetryKey]);

  const activeSearch = query && searchState?.query === query ? searchState : null;
  const searching = Boolean(query && !activeSearch);

  const handleMainChange = (competitionId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [competitionId]: { ...prev[competitionId], [field]: value },
    }));
    setStatusById((prev) => ({ ...prev, [competitionId]: null }));
  };

  const handleCategoryChange = (competitionId, categoryId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [competitionId]: {
        ...prev[competitionId],
        categories: {
          ...prev[competitionId]?.categories,
          [categoryId]: {
            ...prev[competitionId]?.categories?.[categoryId],
            [field]: value,
          },
        },
      },
    }));
    setStatusById((prev) => ({ ...prev, [competitionId]: null }));
  };

  const handleCancelEdit = (competition) => {
    setDrafts((prev) => ({ ...prev, [competition.id]: buildDraft(competition) }));
    setStatusById((prev) => ({ ...prev, [competition.id]: null }));
    setEditingById((prev) => ({ ...prev, [competition.id]: false }));
  };

  const handleSave = async (competition) => {
    const draft = drafts[competition.id];
    if (!draft) return;

    setSavingById((prev) => ({ ...prev, [competition.id]: true }));
    setStatusById((prev) => ({ ...prev, [competition.id]: null }));

    try {
      const payload = {
        start: draft.start.trim() === '' ? null : Number(draft.start.trim()),
        end: draft.end.trim() === '' ? null : Number(draft.end.trim()),
        categories: (competition.categories || []).map((cat) => {
          const catDraft = draft.categories[cat.id] || { start: '', end: '' };
          return {
            categoryId: cat.id,
            start: catDraft.start.trim() === '' ? null : Number(catDraft.start.trim()),
            end: catDraft.end.trim() === '' ? null : Number(catDraft.end.trim()),
          };
        }),
      };

      const res = await apiClient.saveCompetitionTrunkRanges(accessToken, competition.id, payload);
      const updatedComp = res.competition;
      setCompetitions((prev) => prev.map((c) => (c.id === updatedComp.id ? updatedComp : c)));
      setDrafts((prev) => ({ ...prev, [updatedComp.id]: buildDraft(updatedComp) }));
      setEditingById((prev) => ({ ...prev, [updatedComp.id]: false }));
      setStatusById((prev) => ({
        ...prev,
        [competition.id]: { success: res.message || 'Saved.' },
      }));
    } catch (err) {
      setStatusById((prev) => ({
        ...prev,
        [competition.id]: { error: humanizeError(err.message, 'Could not save trunk number ranges.') },
      }));
    } finally {
      setSavingById((prev) => ({ ...prev, [competition.id]: false }));
    }
  };

  const handleParticipantSaved = (updated, message) => {
    setSelectedParticipant(null);
    setNotice(message || `Saved ${updated.participantName}.`);
    setSearchState((prev) => {
      if (!prev?.participants) return prev;
      return {
        ...prev,
        participants: prev.participants.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)),
      };
    });
    setPanelRefreshKey((v) => v + 1);
    loadRanges({ silent: true });
  };

  const panelCompetition = panelCompetitionId
    ? competitions.find((c) => c.id === panelCompetitionId) || null
    : null;

  const totalPaid = competitions.reduce((sum, c) => sum + (c.paidCount || 0), 0);
  const totalAssigned = competitions.reduce((sum, c) => sum + (c.assignedCount || 0), 0);

  return (
    <div className="space-y-5">
      {/* Compact top bar: search left + 3 real-data stat chips right */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full max-w-[560px]">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#fb784b]"
              aria-hidden="true"
            />
            <input
              type="search"
              maxLength={120}
              autoComplete="off"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search participant by name, phone or registration code"
              className="h-11 w-full rounded-xl border border-white/15 bg-[#171717] pr-10 pl-10 text-sm text-white placeholder:text-zinc-400 focus-visible:border-[#fb784b] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear participant search"
                className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {!loading && !loadError && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium tabular-nums">
              <span className="rounded-full border border-white/10 bg-[#171717] px-3 py-1.5 text-zinc-300">
                <strong className="font-semibold text-white">{competitions.length}</strong>{' '}
                competition{competitions.length === 1 ? '' : 's'}
              </span>
              <span className="rounded-full border border-white/10 bg-[#171717] px-3 py-1.5 text-zinc-300">
                <strong className="font-semibold text-white">{totalPaid}</strong> paid
              </span>
              <span className="rounded-full border border-white/10 bg-[#171717] px-3 py-1.5 text-zinc-300">
                <strong className="font-semibold text-[#fb784b]">{totalAssigned}</strong>{' '}
                number{totalAssigned === 1 ? '' : 's'} assigned
              </span>
            </div>
          )}
        </div>

        {searching && (
          <p role="status" className="flex items-center gap-2 text-xs text-zinc-300">
            <Loader2 className="size-4 animate-spin text-[#fb784b]" aria-hidden="true" />
            Searching paid participants…
          </p>
        )}

        {activeSearch?.error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <span>{activeSearch.error}</span>
            <AdminButton
              variant="secondary"
              onClick={() => {
                setSearchState(null);
                setSearchRetryKey((v) => v + 1);
              }}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Retry search
            </AdminButton>
          </div>
        )}

        {activeSearch?.participants && (
          <div className="space-y-2">
            {activeSearch.participants.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-white/15 bg-[#171717] px-4 py-4">
                <div>
                  <p className="text-sm font-semibold text-white">
                    No participants found for &ldquo;{query}&rdquo;
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Check the spelling, or try a registration code or the last 4 digits of a phone number.
                  </p>
                </div>
                <AdminButton variant="secondary" onClick={() => setSearchInput('')}>
                  Clear search
                </AdminButton>
              </div>
            ) : (
              <>
                {activeSearch.searchMeta?.fuzzyOnly && (
                  <p role="status" className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
                    No exact match for &ldquo;{query}&rdquo;. Showing similar names.
                  </p>
                )}
                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#171717]">
                  {activeSearch.participants.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (p.competitionId && p.competitionId !== selectedCompetition?.id) {
                          selectCompetitionInUrl(p.competitionId);
                        }
                        setSelectedParticipant(p);
                      }}
                      className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition-colors hover:bg-white/[0.04]"
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                          <span><HighlightedText text={p.participantName} query={query} /></span>
                          {p.matchMeta?.isFuzzy && (
                            <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 uppercase">
                              Similar name
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-zinc-400">
                          <span className="font-mono text-[#fb784b]">{p.registrationCode}</span>
                          {' · '}
                          {p.mobileNumber}
                          {' · '}
                          {p.competition?.name} — {p.category?.name}
                        </p>
                      </div>
                      <span
                        className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
                          p.trunkNumber != null
                            ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-white/[0.05] text-zinc-400'
                        }`}
                      >
                        {p.trunkNumber != null ? `#${p.trunkNumber}` : 'Not assigned'}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </section>

      <AdminToast message={notice} onClose={() => setNotice('')} />

      {loading && <CardsSkeleton />}

      {!loading && loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-red-500/40 bg-red-500/10 p-5 text-sm text-red-200"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-red-400" aria-hidden="true" />
            <div>
              <p className="font-semibold text-white">Couldn&apos;t load trunk ranges</p>
              <p className="mt-0.5 text-xs text-red-200/90">{loadError}</p>
            </div>
          </div>
          <AdminButton variant="secondary" onClick={() => loadRanges()}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Retry
          </AdminButton>
        </div>
      )}

      {!loading && !loadError && competitions.length === 0 && (
        <div role="status" className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#171717] px-6 py-12 text-center">
          <p className="text-base font-semibold text-white">No active competitions</p>
          <p className="mt-1.5 max-w-sm text-xs text-zinc-400">
            Active competitions will appear here once they are published or open for registration.
          </p>
          <AdminButton variant="secondary" onClick={() => loadRanges()} className="mt-4">
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Refresh
          </AdminButton>
        </div>
      )}

      {!loading && !loadError && competitions.length > 0 && selectedCompetition && (
        <div className="space-y-5">
          <CompetitionStrip
            competitions={competitions}
            selectedId={selectedCompetition.id}
            onSelect={requestSelectCompetition}
          />

          <CompetitionRangeCard
            key={selectedCompetition.id}
            competition={selectedCompetition}
            draft={drafts[selectedCompetition.id] || buildDraft(selectedCompetition)}
            isEditing={Boolean(editingById[selectedCompetition.id])}
            allCompetitions={competitions}
            allDrafts={drafts}
            saving={Boolean(savingById[selectedCompetition.id])}
            status={statusById[selectedCompetition.id]}
            onStartEdit={() =>
              setEditingById((prev) => ({ ...prev, [selectedCompetition.id]: true }))
            }
            onCancelEdit={() => handleCancelEdit(selectedCompetition)}
            onOpenParticipants={() => setPanelCompetitionId(selectedCompetition.id)}
            onChangeMain={(field, value) =>
              handleMainChange(selectedCompetition.id, field, value)
            }
            onChangeCategory={(catId, field, value) =>
              handleCategoryChange(selectedCompetition.id, catId, field, value)
            }
            onSave={() => handleSave(selectedCompetition)}
          />
        </div>
      )}

      <AdminConfirmDialog
        isOpen={Boolean(pendingSelectId)}
        title="Discard changes?"
        message="You have unsaved range changes for this competition. Switching now will discard them."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={confirmDiscardAndSwitch}
        onCancel={() => setPendingSelectId(null)}
      />

      {panelCompetition && (
        <CompetitionParticipantsPanel
          competition={panelCompetition}
          accessToken={accessToken}
          refreshKey={panelRefreshKey}
          paused={Boolean(selectedParticipant)}
          onClose={() => setPanelCompetitionId(null)}
          onSelectParticipant={(p) => setSelectedParticipant(p)}
        />
      )}

      {selectedParticipant && (
        <AssignParticipantModal
          participant={selectedParticipant}
          competitions={competitions}
          accessToken={accessToken}
          onClose={() => setSelectedParticipant(null)}
          onSaved={handleParticipantSaved}
        />
      )}
    </div>
  );
}
