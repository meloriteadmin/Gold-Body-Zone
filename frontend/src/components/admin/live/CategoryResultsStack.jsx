import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Crown, ExternalLink, Layers, Swords } from 'lucide-react';
import { AdminButton, AdminEmptyState, AdminStatusBadge } from '../AdminUi.jsx';
import { resolveCategoryWinnerStandings } from './CategoryWinnerModal.jsx';

export function computeCutoffTieSet(rows, limit) {
  const active = (rows || []).filter((r) => !r.eliminated);
  if (!limit || limit <= 0 || active.length <= limit) return new Set();
  const cutVotes = active[limit - 1]?.votes;
  const nextVotes = active[limit]?.votes;
  if (cutVotes == null || cutVotes !== nextVotes) return new Set();
  return new Set(active.filter((r) => r.votes === cutVotes).map((r) => r.registrationId));
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function getCardMeta(entry) {
  if (entry.kind === 'COMPARISON') {
    return {
      id: entry.heatId,
      title: `Comparison ${entry.comparisonNumber}${entry.trunkSummary ? ` · ${entry.trunkSummary}` : ''}`,
      modalTarget: 'COMPARISON',
      scoreLabel: 'Votes',
    };
  }
  const roundTitle = entry.round === 1
    ? (entry.eliminationNumber ? `Elimination ${entry.eliminationNumber}` : 'Elimination round')
    : entry.round === 2
      ? 'Ranking'
      : 'Title round';
  return {
    id: entry.heatId,
    title: roundTitle,
    modalTarget: entry.round,
    scoreLabel: entry.round === 2 ? 'Score' : 'Votes',
  };
}

function getCardRows(entry) {
  const hasVotes = (entry.judgesSubmitted ?? 0) > 0;
  if (!hasVotes) return [];
  if (entry.kind === 'COMPARISON' || entry.round === 1) {
    const rawRows = entry.liveResults?.rows || [];
    // Tie badge ONLY when crossing the cut-off
    const cutoffTieSet = computeCutoffTieSet(rawRows, entry.target);
    const advSet = new Set(
      entry.kind === 'ROUND' && entry.round === 1
        ? entry.decisionSaved
          ? entry.advancementIds || []
          : rawRows
            .filter((r) => !r.eliminated && !cutoffTieSet.has(r.registrationId))
            .slice(0, entry.target || 0)
            .map((r) => r.registrationId)
        : []
    );
    return rawRows.map((r) => ({
      registrationId: r.registrationId,
      position: r.position,
      trunkNumber: r.participant?.trunkNumber,
      name: r.participant?.participantName || '—',
      score: r.votes,
      isTied: cutoffTieSet.has(r.registrationId),
      advances: advSet.has(r.registrationId),
    }));
  }
  if (entry.round === 2) {
    return (entry.liveResults?.rows || []).map((r) => ({
      registrationId: r.registrationId,
      position: r.position,
      trunkNumber: r.participant?.trunkNumber,
      name: r.participant?.participantName || '—',
      score: r.total,
      isTied: Boolean(r.isTied),
      advances: false,
    }));
  }
  const titleList = Array.isArray(entry.liveResults) ? entry.liveResults : [];
  const firstTitle = titleList[0];
  if (!firstTitle) return [];
  const topVotes = firstTitle.votes?.[0]?.votes || 0;
  return (firstTitle.votes || []).map((r, idx) => ({
    registrationId: r.registrationId,
    position: idx + 1,
    trunkNumber: r.participant?.trunkNumber,
    name: r.participant?.participantName || '—',
    score: r.votes,
    isTied: Boolean(firstTitle.isTied && r.votes === topVotes && topVotes > 0),
    advances: Boolean(!firstTitle.isTied && firstTitle.winnerId === r.registrationId),
  }));
}

function ResultCard({ entry, defaultExpanded, onOpenModal, hasUnsavedInPopup = false }) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showEliminated, setShowEliminated] = useState(false);
  const meta = getCardMeta(entry);
  const isLive = entry.status === 'OPEN';
  const hasVotes = (entry.judgesSubmitted ?? 0) > 0;
  const rows = useMemo(() => getCardRows(entry), [entry]);
  const isSavedElim = entry.kind === 'ROUND' && entry.round === 1 && Boolean(entry.decisionSaved);
  const advancingRows = useMemo(
    () => (isSavedElim ? rows.filter((r) => r.advances) : rows),
    [isSavedElim, rows]
  );
  const eliminatedRows = useMemo(
    () => (isSavedElim ? rows.filter((r) => !r.advances) : []),
    [isSavedElim, rows]
  );
  const top3Trunks = advancingRows
    .slice(0, 3)
    .map((r) => (r.trunkNumber != null ? `#${r.trunkNumber}` : null))
    .filter(Boolean)
    .join(', ');
  const tiebreaks = Array.isArray(entry.tiebreaks) ? entry.tiebreaks : [];

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-[#1a1a1a] transition-all duration-200 motion-safe:animate-[fadeSlideDown_220ms_ease-out] ${
        isLive ? 'border-[#F15A24]/50 ring-1 ring-[#F15A24]/20' : 'border-white/10'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-left"
        >
          {expanded
            ? <ChevronDown className="size-4 shrink-0 text-zinc-400" aria-hidden="true" />
            : <ChevronRight className="size-4 shrink-0 text-zinc-400" aria-hidden="true" />}
          <span className="truncate font-display text-lg font-bold tracking-wide text-white uppercase">
            {meta.title}
          </span>
          {isSavedElim && (
            <span className="text-xs font-medium text-zinc-300 tabular-nums">
              Saved {formatTime(entry.savedAt)} · {advancingRows.length} advance
            </span>
          )}
          <AdminStatusBadge tone={isLive ? 'amber' : 'green'}>
            {isLive ? 'Live' : 'Closed'}
          </AdminStatusBadge>
          {entry.kind === 'ROUND' && entry.round === 1 && !entry.decisionSaved && !isLive && (
            <AdminStatusBadge tone="amber">Not saved yet</AdminStatusBadge>
          )}
          {hasUnsavedInPopup && (
            <AdminStatusBadge tone="amber">Unsaved changes in popup</AdminStatusBadge>
          )}
          {entry.round === 2 && entry.rankingSaved && (
            <AdminStatusBadge tone="green">Saved</AdminStatusBadge>
          )}
          {entry.round === 2 && entry.liveResults?.adminRanked && (
            <AdminStatusBadge tone="amber">Decided by admin</AdminStatusBadge>
          )}
          {!isSavedElim && (
            <span className="text-xs text-zinc-400 tabular-nums">{formatTime(entry.openedAt)}</span>
          )}
          <span className="text-xs text-zinc-300 tabular-nums">
            Judges submitted: <strong className="text-white">{entry.judgesSubmitted ?? 0} / {entry.totalJudges ?? 0}</strong>
          </span>
          {!expanded && !isSavedElim && top3Trunks && (
            <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-semibold text-[#fb784b] tabular-nums">
              Top: {top3Trunks}
            </span>
          )}
        </button>

        <AdminButton
          variant="secondary"
          onClick={() => onOpenModal?.(meta.modalTarget)}
          className="min-h-9 px-3 py-1.5"
        >
          Open <ExternalLink className="size-3.5" aria-hidden="true" />
        </AdminButton>
      </div>

      {expanded && (
        <div className="border-t border-white/[0.08]">
          {!hasVotes ? (
            <p className="px-5 py-6 text-center text-xs text-zinc-400">
              Waiting for judges&apos; votes
            </p>
          ) : entry.round === 3 && Array.isArray(entry.liveResults) ? (
            <div className="divide-y divide-white/[0.06]">
              {entry.liveResults.map((tr) => (
                <div key={tr.title} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
                  <div className="min-w-0">
                    <span className="font-semibold text-white">{tr.title}</span>
                    {tr.resolvedNote && (
                      <p className="mt-0.5 text-[11px] text-amber-300">{tr.resolvedNote}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {tr.isTied ? (
                      <AdminStatusBadge tone="amber">Tie</AdminStatusBadge>
                    ) : tr.winnerParticipant ? (
                      <span className="text-xs font-semibold text-emerald-300 tabular-nums">
                        #{tr.winnerParticipant.trunkNumber} {tr.winnerParticipant.participantName}
                        {' '}({tr.votes?.find((v) => v.registrationId === tr.winnerId)?.votes ?? 0} votes)
                      </span>
                    ) : (
                      <span className="text-xs text-zinc-500">No winner</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : advancingRows.length === 0 && eliminatedRows.length === 0 ? (
            <p className="px-5 py-6 text-center text-xs text-zinc-400">
              No results recorded.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-white/[0.08] bg-[#141414] text-xs font-medium text-zinc-400">
                  <tr>
                    <th className="w-16 px-4 py-2.5">#</th>
                    <th className="w-24 px-4 py-2.5">Trunk no.</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="w-24 px-4 py-2.5 text-right">{meta.scoreLabel}</th>
                    <th className="w-28 px-4 py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {advancingRows.map((r, idx) => (
                    <tr key={r.registrationId} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-semibold text-white tabular-nums">
                        {isSavedElim ? idx + 1 : (r.position ?? '—')}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-[#fb784b] tabular-nums">
                        #{r.trunkNumber ?? '—'}
                      </td>
                      <td className="truncate px-4 py-2.5 font-medium text-white">
                        {r.name}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-white tabular-nums">
                        {r.score ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {!isSavedElim && r.isTied && <AdminStatusBadge tone="amber">Tie</AdminStatusBadge>}
                          {r.advances && (
                            <span className="font-bold text-emerald-400" title="Advancing">✓</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {isSavedElim && showEliminated && eliminatedRows.map((r) => (
                    <tr key={r.registrationId} className="opacity-60 hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-semibold text-zinc-400 tabular-nums">
                        {r.position ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-[#fb784b] tabular-nums">
                        #{r.trunkNumber ?? '—'}
                      </td>
                      <td className="truncate px-4 py-2.5 font-medium text-zinc-300">
                        {r.name}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-zinc-300 tabular-nums">
                        {r.score ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <AdminStatusBadge tone="grey">Out</AdminStatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {isSavedElim && eliminatedRows.length > 0 && (
                <div className="border-t border-white/[0.06] px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setShowEliminated((v) => !v)}
                    className="text-xs font-medium text-zinc-400 underline-offset-2 hover:text-white hover:underline"
                  >
                    {showEliminated ? 'Hide eliminated' : `Show ${eliminatedRows.length} eliminated`}
                  </button>
                </div>
              )}
            </div>
          )}

          {tiebreaks.length > 0 && (
            <div className="space-y-1 border-t border-white/[0.08] bg-[#141414]/60 px-4 py-2.5 text-xs text-zinc-300 sm:px-5">
              {tiebreaks.map((tb, idx) => {
                const tbNum = tb.tiebreakNumber || idx + 1;
                const count = tb.participantIds?.length || 0;
                const picks = tb.target ?? 1;
                const statusWord = tb.status === 'CANCELLED' ? 'cancelled' : tb.status === 'OPEN' ? 'live' : 'closed';
                return (
                  <div key={tb.id || idx} className="flex items-center gap-2 tabular-nums">
                    <Swords className="size-3.5 shrink-0 text-[#fb784b]" aria-hidden="true" />
                    <span>
                      <strong>Tie-break {tbNum}</strong>
                      {tb.status !== 'CANCELLED' && ` · ${count} athlete${count === 1 ? '' : 's'} · ${picks} pick${picks === 1 ? '' : 's'}`}
                      {` · ${statusWord}`}
                      {tb.status !== 'CANCELLED' && ` ${tb.submittedCount}/${tb.totalJudges} judges`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function CategoryResultsStack({ division, onOpenModal, unsavedHeatId = null }) {
  const winner = division?.categoryWinner || null;
  const winnerInfo = useMemo(
    () => (winner ? resolveCategoryWinnerStandings(division) : null),
    [winner, division]
  );

  const entries = useMemo(() => {
    const roundEntries = (division?.rounds || []).map((r) => ({ ...r, kind: 'ROUND' }));
    return roundEntries.sort((a, b) => {
      const aLive = a.status === 'OPEN' ? 1 : 0;
      const bLive = b.status === 'OPEN' ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return new Date(b.openedAt || 0) - new Date(a.openedAt || 0);
    });
  }, [division?.rounds]);

  return (
    <section className="space-y-3 pt-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
          Results
        </h3>
        {(entries.length > 0 || winner) && (
          <span className="text-xs text-zinc-400 tabular-nums">
            {entries.length} {entries.length === 1 ? 'round' : 'rounds'}
          </span>
        )}
      </div>

      {winner && (
        <article className="overflow-hidden rounded-2xl border-2 border-amber-400/60 bg-gradient-to-br from-amber-500/15 via-[#1a1a1a] to-[#1a1a1a] shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
                <Crown className="size-4" aria-hidden="true" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-lg font-bold tracking-wide text-white uppercase">
                    Category Winner
                  </span>
                  <AdminStatusBadge tone="amber">Confirmed</AdminStatusBadge>
                  <span className="text-xs text-zinc-400 tabular-nums">
                    {formatTime(winner.confirmedAt)}
                  </span>
                </div>
                <p className="mt-0.5 text-sm font-semibold text-amber-200 tabular-nums">
                  #{winner.participant?.trunkNumber ?? '—'} {winner.participant?.participantName || '—'}
                </p>
              </div>
            </div>
            <AdminButton
              variant="secondary"
              onClick={() => onOpenModal?.('WINNER')}
              className="min-h-9 px-3 py-1.5"
            >
              Open <ExternalLink className="size-3.5" aria-hidden="true" />
            </AdminButton>
          </div>
          {winnerInfo?.standings?.length > 1 && (
            <div className="divide-y divide-white/[0.05] border-t border-white/[0.08] bg-[#141414]/60 px-4 py-1 sm:px-5">
              {winnerInfo.standings.slice(1).map((s) => (
                <div key={s.registrationId} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <span className="flex items-center gap-2.5 tabular-nums">
                    <span className="w-5 font-semibold text-zinc-400">{s.position}</span>
                    <span className="font-semibold text-[#fb784b]">#{s.trunkNumber ?? '—'}</span>
                    <span className="text-zinc-200">{s.name}</span>
                  </span>
                  <span className="text-zinc-400 tabular-nums">
                    {s.score} {s.scoreLabel}
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>
      )}

      {entries.length === 0 && !winner ? (
        <AdminEmptyState
          icon={Layers}
          title="No results yet"
          description="No results yet. Start a round to see results here."
        />
      ) : (
        <div className="space-y-3">
          {entries.map((entry, idx) => (
            <ResultCard
              key={entry.heatId}
              entry={entry}
              defaultExpanded={idx === 0 && !winner}
              onOpenModal={onOpenModal}
              hasUnsavedInPopup={Boolean(unsavedHeatId && entry.heatId === unsavedHeatId)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
