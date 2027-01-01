import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2,
  Crown, Gavel, History, Layers, MapPin, MoreHorizontal, RefreshCw,
  RotateCcw, ScrollText, Trophy,
} from 'lucide-react';
import { AdminButton, AdminConfirmDialog } from '../AdminUi.jsx';
import { Z_INDEX } from '../../../constants/zIndex.js';
import { StatusBadge } from '../../common/StatusBadge.jsx';
import { formatDate } from '../../../utils/formatters.js';
import { GhostButton } from './liveUi.jsx';

const number = new Intl.NumberFormat('en-IN');

function OverviewSection({ title, children }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-4 font-display text-2xl sm:text-3xl font-bold tracking-wide text-white uppercase">{title}</h3>
      {children}
    </section>
  );
}

function CategoryCard({ category, division, isLive, onClick }) {
  const qualifiers = division.qualifiers.length;
  const rounds = division.rounds?.length ?? 0;
  const [variant, status] = isLive ? ['pending', 'Live now']
    : qualifiers ? ['confirmed', `${qualifiers} picked for finals`]
      : rounds ? ['completed', `${rounds} ${rounds === 1 ? 'round' : 'rounds'}`] : ['draft', 'Not started'];

  return (
    <button
      type="button"
      onClick={onClick}
      className="group min-w-0 rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 text-left sm:p-6 transition-colors hover:border-[#F15A24]/55 hover:bg-[#202020] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F15A24]"
    >
      <span className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 font-display text-xl font-bold leading-tight sm:text-2xl text-white">
          <Layers className="hidden size-4 shrink-0 text-[#fb784b] sm:block" aria-hidden="true" /> {division.categoryName}
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-zinc-500 group-hover:text-[#fb784b]" aria-hidden="true" />
      </span>
      <span className="mt-2 block"><StatusBadge variant={variant}>{status}</StatusBadge></span>
      <span className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
        <span>
          <span className="block text-lg font-bold text-white tabular-nums sm:text-2xl">{number.format(category?.eligibleCount ?? 0)}</span>
          <span className="text-xs text-zinc-400">Ready</span>
        </span>
        <span>
          <span className="block text-lg font-bold text-white tabular-nums sm:text-2xl">{number.format(category?.unverifiedCount ?? 0)}</span>
          <span className="text-xs text-zinc-400">Awaiting check-in</span>
        </span>
      </span>
    </button>
  );
}

function ResetScoringDialog({ isOpen, competitionName, busy, onConfirm, onCancel }) {
  const [typed, setTyped] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    setTyped('');
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.setTimeout(() => inputRef.current?.focus(), 0);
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
  const matches = typed.trim() === String(competitionName || '').trim();

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="reset-scoring-title"
      className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel?.();
      }}
    >
      <div className={`relative ${Z_INDEX.NESTED_MODAL} w-full max-w-md rounded-2xl border border-red-500/30 bg-[#171717] p-6 text-white shadow-2xl`}>
        <h3 id="reset-scoring-title" className="font-display text-2xl font-bold tracking-wide text-white uppercase">
          Reset scoring?
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-zinc-300">
          This permanently deletes all live scoring rounds, votes, and titles for{' '}
          <strong className="text-white">{competitionName}</strong>. Participants and payments stay safe.
        </p>
        <label className="mt-4 block text-xs font-medium text-zinc-300">
          Type <strong className="text-white">{competitionName}</strong> to confirm
          <input
            ref={inputRef}
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={competitionName}
            className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-[#222222] px-3 text-sm text-white placeholder:text-zinc-500 focus:border-red-400 focus:outline-none"
          />
        </label>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <AdminButton variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </AdminButton>
          <AdminButton variant="danger" disabled={busy || !matches} onClick={onConfirm}>
            {busy ? 'Resetting…' : 'Reset scoring'}
          </AdminButton>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function JudgingOverview({
  dash, categoriesById, loading, busy, onBack, onRefresh, onOpenView, onOpenCategory,
  onOpenHeat, onEndCompetition, onReset,
}) {
  const { competition, judges, openHeat, categories, round1 } = dash;
  const divisions = round1.divisions.filter((division) => !division.groupId);
  const present = categories.reduce((total, category) => total + category.verifiedCount, 0);
  const ready = categories.reduce((total, category) => total + category.eligibleCount, 0);
  const stats = [
    { label: 'Categories', value: divisions.length },
    { label: 'Checked in', value: present },
    { label: 'Ready to judge', value: ready },
    { label: 'Assigned judges', value: judges.length },
  ];

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <div className="space-y-7 sm:space-y-9">
      <section className="rounded-2xl border border-white/10 bg-[#1a1a1a]">
        <div className="flex flex-wrap items-end justify-between gap-4 rounded-t-2xl bg-gradient-to-br from-[#F15A24]/8 via-transparent to-transparent p-4 sm:p-6 lg:flex-nowrap">
          <div className="min-w-0">
            <button type="button" onClick={onBack} className="-ml-1 inline-flex items-center gap-1.5 rounded-md p-1 text-xs font-semibold text-zinc-300 hover:text-[#fb784b]">
              <ArrowLeft className="size-4" aria-hidden="true" /> All competitions
            </button>
            <h2 className="mt-2 font-display text-4xl leading-none font-extrabold tracking-wide text-white uppercase sm:text-5xl">{competition.name}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-400">
              <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4 text-[#fb784b]" aria-hidden="true" />{competition.eventDate ? formatDate(competition.eventDate) : 'Date to be set'}</span>
              <span className="inline-flex items-center gap-1.5"><MapPin className="size-4 text-[#fb784b]" aria-hidden="true" />{competition.venue || 'Venue to be set'}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
            <GhostButton onClick={() => onOpenView('FINALS')} className="hidden min-h-10 lg:inline-flex">
              <Crown className="size-3.5 text-[#fb784b]" aria-hidden="true" />
              Finals
            </GhostButton>
            <GhostButton onClick={() => onOpenView('RESULTS')} className="hidden min-h-10 lg:inline-flex">
              <Trophy className="size-3.5 text-[#fb784b]" aria-hidden="true" />
              Results
            </GhostButton>
            <GhostButton onClick={() => onOpenView('JUDGES')} className="min-h-10">
              <Gavel className="size-3.5 text-[#fb784b]" aria-hidden="true" />
              Judges &amp; links
              <span className="ml-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 tabular-nums">
                {number.format(judges.length)}
              </span>
            </GhostButton>
            <GhostButton onClick={onRefresh} disabled={loading} className="min-h-10">
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
            </GhostButton>

            <div className="relative" ref={menuRef}>
              <GhostButton
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More competition controls"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="min-h-10 w-10 justify-center px-0"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </GhostButton>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-white/15 bg-[#1b1b1b] py-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onOpenView('FINALS'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white lg:hidden"
                  >
                    <Crown className="size-4 text-[#fb784b]" aria-hidden="true" />
                    Finals
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onOpenView('RESULTS'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white lg:hidden"
                  >
                    <Trophy className="size-4 text-[#fb784b]" aria-hidden="true" />
                    Results
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onOpenView('HISTORY'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <History className="size-4 text-zinc-400" aria-hidden="true" />
                    Form history
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onOpenView('LOG'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <ScrollText className="size-4 text-zinc-400" aria-hidden="true" />
                    Decisions log
                  </button>
                  <div className="my-1.5 border-t border-white/10" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy || Boolean(openHeat)}
                    title={openHeat ? 'Close the current open form first.' : 'End competition and move to History'}
                    onClick={() => { setMenuOpen(false); setConfirmEndOpen(true); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CheckCircle2 className="size-4 text-zinc-400" aria-hidden="true" />
                    End competition
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    onClick={() => { setMenuOpen(false); setConfirmResetOpen(true); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-red-300 hover:bg-red-500/10 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RotateCcw className="size-4 text-red-400" aria-hidden="true" />
                    Reset scoring
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-2xl border-t border-white/10 bg-white/10 sm:grid-cols-4">
          {stats.map(({ label, value }) => (
            <div key={label} className="bg-[#161616] px-4 py-3 sm:px-6">
              <dt className="text-xs font-semibold leading-relaxed text-zinc-400">{label}</dt>
              <dd className="mt-1 text-2xl font-bold text-white tabular-nums">{number.format(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {openHeat && (
        <button type="button" onClick={onOpenHeat} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-left hover:bg-amber-500/15 sm:p-5">
          <span className="flex min-w-0 items-center gap-3">
            <Activity className="size-5 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              <span className="block text-xs font-bold text-amber-300">Live on judges’ screens</span>
              <span className="mt-1 block text-sm font-bold text-white">{openHeat.label} · {openHeat.submittedCount}/{openHeat.totalJudges} submitted</span>
            </span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-black">
            Open live form <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </span>
        </button>
      )}

      <OverviewSection title="Category judging">
        {divisions.length ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 md:[grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
            {divisions.map((division) => (
              <CategoryCard key={division.divisionKey} division={division} category={categoriesById.get(division.categoryId)}
                isLive={openHeat?.categoryId === division.categoryId} onClick={() => onOpenCategory(division.divisionKey)} />
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-white/15 bg-[#1a1a1a] p-5 text-sm text-zinc-400">Add categories in Competitions to start judging.</p>
        )}
      </OverviewSection>

      <AdminConfirmDialog
        isOpen={confirmEndOpen}
        title="End competition?"
        message={`End "${competition.name}" and move it to History?`}
        confirmLabel="End competition"
        tone="primary"
        busy={busy}
        onConfirm={() => {
          setConfirmEndOpen(false);
          onEndCompetition?.({ skipConfirm: true });
        }}
        onCancel={() => setConfirmEndOpen(false)}
      />

      <ResetScoringDialog
        isOpen={confirmResetOpen}
        competitionName={competition.name}
        busy={busy}
        onConfirm={() => {
          setConfirmResetOpen(false);
          onReset?.({ skipConfirm: true });
        }}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
