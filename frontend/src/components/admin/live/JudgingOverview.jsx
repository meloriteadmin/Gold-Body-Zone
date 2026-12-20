import {
  Activity, ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, ClipboardCheck,
  Crown, Gavel, Hash, History, Layers, MapPin, RefreshCw, RotateCcw, ScrollText, Trophy,
} from 'lucide-react';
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

function ActionTile({ icon: Icon, title, description, badge, variant = 'draft', onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-w-0 flex-col items-start rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 text-left sm:p-6 transition-colors hover:border-[#F15A24]/55 hover:bg-[#202020] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F15A24]"
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="grid size-10 shrink-0 place-items-center sm:size-12 rounded-xl bg-[#F15A24]/12 text-[#fb784b]">
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-zinc-500 group-hover:text-[#fb784b]" aria-hidden="true" />
      </span>
      <span className="mt-3 text-sm font-bold text-white sm:mt-5 sm:text-lg">{title}</span>
      <span className="mt-1 mb-3 flex-1 text-xs leading-relaxed text-zinc-400 sm:text-sm">{description}</span>
      <StatusBadge variant={variant} withDot={false}>{badge}</StatusBadge>
    </button>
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

export function JudgingOverview({
  dash, categoriesById, loading, busy, onBack, onRefresh, onOpenView, onOpenCategory,
  onOpenHeat, onEndCompetition, onReset,
}) {
  const { competition, judges, openHeat, categories, round1, finals, overallTitleAwards = [] } = dash;
  const divisions = round1.divisions.filter((division) => !division.groupId);
  const present = categories.reduce((total, category) => total + category.verifiedCount, 0);
  const ready = categories.reduce((total, category) => total + category.eligibleCount, 0);
  const rangesSet = categories.filter((category) => category.trunkStart != null && category.trunkEnd != null).length;
  const finalists = finals?.finalists?.length ?? 0;
  const stats = [
    { label: 'Categories', value: divisions.length },
    { label: 'Checked in', value: present },
    { label: 'Ready to judge', value: ready },
    { label: 'Assigned judges', value: judges.length },
  ];

  return (
    <div className="space-y-7 sm:space-y-9">
      <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#1a1a1a]">
        <div className="flex flex-wrap items-end justify-between gap-4 bg-gradient-to-br from-[#F15A24]/8 via-transparent to-transparent p-4 sm:p-6">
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
          <GhostButton onClick={onRefresh} disabled={loading} className="min-h-10">
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
          </GhostButton>
        </div>
        <dl className="grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 sm:grid-cols-4">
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

      <OverviewSection title="Check-in & setup">
        <div className="grid grid-cols-2 gap-3 sm:gap-5 [&>:last-child]:col-span-2 sm:grid-cols-3 sm:[&>:last-child]:col-span-1">
          <ActionTile icon={ClipboardCheck} title="Check-in & attendance" description="Confirm arrivals and enter trunk numbers."
            badge={`${number.format(present)} present`} variant={present ? 'confirmed' : 'draft'} onClick={() => onOpenView('CHECKIN')} />
          <ActionTile icon={Hash} title="Trunk number ranges" description="Set the number range for each category."
            badge={`${rangesSet}/${categories.length} configured`} variant={rangesSet < categories.length ? 'pending' : 'confirmed'} onClick={() => onOpenView('RANGES')} />
          <ActionTile icon={Gavel} title="Judges & links" description="Manage the panel and copy private scoring links."
            badge={`${number.format(judges.length)} assigned`} variant={judges.length ? 'completed' : 'pending'} onClick={() => onOpenView('JUDGES')} />
        </div>
      </OverviewSection>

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

      <OverviewSection title="Finals & results">
        <div className="grid grid-cols-2 gap-3 sm:gap-5">
          <ActionTile icon={Crown} title="Finals" description="Run elimination, ranking, and title rounds."
            badge={`${finalists} ${finalists === 1 ? 'finalist' : 'finalists'}`} variant={finalists ? 'confirmed' : 'draft'} onClick={() => onOpenView('FINALS')} />
          <ActionTile icon={Trophy} title="Final results" description="Review winners, placements, and print results."
            badge={`${overallTitleAwards.length} ${overallTitleAwards.length === 1 ? 'title' : 'titles'}`} variant={overallTitleAwards.length ? 'confirmed' : 'draft'} onClick={() => onOpenView('RESULTS')} />
        </div>
      </OverviewSection>

      <OverviewSection title="Competition controls">
        <div className="grid grid-cols-2 gap-3 sm:gap-5">
          <ActionTile icon={History} title="Form history" description="Review rounds sent to judges."
            badge={`${dash.heats.length} ${dash.heats.length === 1 ? 'form' : 'forms'}`} onClick={() => onOpenView('HISTORY')} />
          <ActionTile icon={ScrollText} title="Decisions log" description="Review scoring edits and winner decisions."
            badge={`${dash.decisionLog.length} ${dash.decisionLog.length === 1 ? 'entry' : 'entries'}`} onClick={() => onOpenView('LOG')} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <GhostButton disabled={busy || Boolean(openHeat)} onClick={onEndCompetition}>
            <CheckCircle2 className="size-3.5" aria-hidden="true" /> End competition
          </GhostButton>
          <GhostButton disabled={busy} onClick={onReset} className="border-red-500/25 text-red-300">
            <RotateCcw className="size-3.5" aria-hidden="true" /> Reset scoring
          </GhostButton>
        </div>
      </OverviewSection>
    </div>
  );
}
