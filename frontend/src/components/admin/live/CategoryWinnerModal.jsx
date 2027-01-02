import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Crown, Trophy, Undo2, X } from 'lucide-react';
import { AdminButton, AdminConfirmDialog, AdminEmptyState, AdminStatusBadge } from '../AdminUi.jsx';
import { Z_INDEX } from '../../../constants/zIndex.js';
import { acquireBodyScrollLock } from '../../../lib/bodyScrollLock.js';

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Resolves the Category Winner standings from the latest SAVED Ranking,
 * or else the advancing athletes of the latest SAVED Elimination.
 */
export function resolveCategoryWinnerStandings(division) {
  const rounds = division?.rounds || [];
  const savedRankings = rounds.filter((r) => r.round === 2 && r.status === 'CLOSED' && r.rankingSaved);
  const latestSavedRanking = savedRankings[savedRankings.length - 1] || null;

  if (latestSavedRanking) {
    const rows = latestSavedRanking.liveResults?.rows || [];
    const standings = rows.map((r, idx) => ({
      position: r.position ?? idx + 1,
      registrationId: r.registrationId,
      trunkNumber: r.participant?.trunkNumber ?? null,
      name: r.participant?.participantName || '—',
      score: r.total ?? 0,
      scoreLabel: 'pts',
    }));
    const sourceOrderHash = `${latestSavedRanking.heatId}:${standings.map((s) => s.registrationId).join(',')}`;
    return {
      hasSavedSource: standings.length > 0,
      sourceType: 'RANKING',
      sourceHeatId: latestSavedRanking.heatId,
      sourceSavedAt: latestSavedRanking.rankingSavedAt || latestSavedRanking.closedAt || null,
      sourceLabel: `From Ranking${latestSavedRanking.rankingSavedAt ? `, saved ${formatTime(latestSavedRanking.rankingSavedAt)}` : ''}`,
      standings,
      defaultWinnerId: standings[0]?.registrationId || null,
      sourceOrderHash,
    };
  }

  const savedElims = rounds.filter((r) => r.round === 1 && r.status === 'CLOSED' && r.decisionSaved);
  const latestSavedElim = savedElims[savedElims.length - 1] || null;
  if (latestSavedElim) {
    const advSet = new Set(latestSavedElim.advancementIds || []);
    const rows = (latestSavedElim.liveResults?.rows || []).filter((r) => advSet.has(r.registrationId));
    const standings = rows.map((r, idx) => ({
      position: idx + 1,
      registrationId: r.registrationId,
      trunkNumber: r.participant?.trunkNumber ?? null,
      name: r.participant?.participantName || '—',
      score: r.votes ?? 0,
      scoreLabel: 'votes',
    }));
    const sourceOrderHash = `${latestSavedElim.heatId}:${standings.map((s) => s.registrationId).join(',')}`;
    return {
      hasSavedSource: standings.length > 0,
      sourceType: 'ELIMINATION',
      sourceHeatId: latestSavedElim.heatId,
      sourceSavedAt: latestSavedElim.savedAt || latestSavedElim.closedAt || null,
      sourceLabel: `From Elimination ${latestSavedElim.eliminationNumber || 1}${latestSavedElim.savedAt ? `, saved ${formatTime(latestSavedElim.savedAt)}` : ''}`,
      standings,
      defaultWinnerId: standings[0]?.registrationId || null,
      sourceOrderHash,
    };
  }

  return {
    hasSavedSource: false,
    sourceType: null,
    sourceHeatId: null,
    sourceSavedAt: null,
    sourceLabel: '',
    standings: [],
    defaultWinnerId: null,
    sourceOrderHash: '',
  };
}

export function CategoryWinnerModal({
  competition,
  division,
  busy,
  onClose,
  onOpenRanking,
  onConfirmWinner,
  onUndoWinner,
}) {
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const releaseLock = acquireBodyScrollLock();
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCloseRef.current?.();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      releaseLock();
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const info = useMemo(() => resolveCategoryWinnerStandings(division), [division]);
  const confirmed = division?.categoryWinner || null;
  const [selectedId, setSelectedId] = useState(
    () => confirmed?.registrationId || info.defaultWinnerId || ''
  );
  const [changing, setChanging] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null); // null | 'CONFIRM' | 'UNDO'

  const effectiveWinnerId = confirmed?.registrationId && !changing
    ? confirmed.registrationId
    : (selectedId || info.defaultWinnerId || '');
  const selectedAthlete = info.standings.find((s) => s.registrationId === effectiveWinnerId) || null;
  const standingsChanged = Boolean(
    confirmed
    && info.hasSavedSource
    && confirmed.sourceOrderHash
    && confirmed.sourceOrderHash !== info.sourceOrderHash
  );

  const handleConfirm = async () => {
    setConfirmDialog(null);
    if (!selectedAthlete || !onConfirmWinner) return;
    const ok = await onConfirmWinner({
      categoryId: division.categoryId,
      groupId: division.groupId || null,
      registrationId: selectedAthlete.registrationId,
      sourceHeatId: info.sourceHeatId,
      sourceSavedAt: info.sourceSavedAt,
      sourceOrderHash: info.sourceOrderHash,
    });
    if (ok) setChanging(false);
  };

  const handleUndo = async () => {
    setConfirmDialog(null);
    if (!onUndoWinner) return;
    const ok = await onUndoWinner(division.categoryId, division.groupId || null);
    if (ok) {
      setSelectedId(info.defaultWinnerId || '');
      setChanging(false);
    }
  };

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Category Winner"
        className={`fixed inset-0 ${Z_INDEX.MODAL_OVERLAY} flex items-center justify-center bg-black/75 p-0 backdrop-blur-sm md:p-4`}
        onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
      >
        <div className={`relative ${Z_INDEX.MODAL} flex h-[100dvh] w-full flex-col overflow-hidden bg-[#171717] text-white shadow-2xl md:h-[85dvh] md:max-h-[820px] md:w-[760px] md:max-w-[94vw] md:rounded-2xl md:border md:border-white/10`}>
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-5 py-4 md:px-6">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
                  Category Winner
                </h3>
                {confirmed ? (
                  <AdminStatusBadge tone="amber">Confirmed</AdminStatusBadge>
                ) : (
                  <AdminStatusBadge tone="grey">Not confirmed</AdminStatusBadge>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {competition?.name} · {division?.categoryName}
                {info.sourceLabel ? ` · ${info.sourceLabel}` : ''}
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#222222] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5 [-webkit-overflow-scrolling:touch] md:p-6">
            {standingsChanged && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/45 bg-amber-500/12 px-4 py-3 text-xs text-amber-100">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
                  Standings changed since the winner was confirmed.
                </span>
                <AdminButton
                  variant="secondary"
                  onClick={() => {
                    setSelectedId(info.defaultWinnerId || '');
                    setChanging(true);
                  }}
                  className="min-h-8 px-3 py-1 text-xs"
                >
                  Review
                </AdminButton>
              </div>
            )}

            {!info.hasSavedSource ? (
              <AdminEmptyState
                icon={Trophy}
                title="Save the Ranking first to see the final standings"
                description="Once Ranking (or an Elimination round) is saved, the final order will appear here so you can confirm the Category Winner."
                action={onOpenRanking ? (
                  <AdminButton
                    variant="primary"
                    onClick={() => {
                      onClose?.();
                      onOpenRanking();
                    }}
                  >
                    Open Ranking
                  </AdminButton>
                ) : null}
              />
            ) : (
              <>
                {selectedAthlete && (
                  <div className="rounded-2xl border-2 border-amber-400/70 bg-gradient-to-br from-amber-500/20 via-amber-500/10 to-[#1a1a1a] p-5 shadow-lg">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3.5">
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
                          <Crown className="size-6" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-[11px] font-bold tracking-wider text-amber-300 uppercase">
                            Category Winner
                          </p>
                          <p className="mt-0.5 font-display text-2xl font-extrabold text-white sm:text-3xl">
                            #{selectedAthlete.trunkNumber ?? '—'} {selectedAthlete.name}
                          </p>
                          <p className="mt-0.5 text-xs text-amber-100/80 tabular-nums">
                            {selectedAthlete.score} {selectedAthlete.scoreLabel}
                            {confirmed && !changing && confirmed.confirmedAt
                              ? ` · Confirmed ${formatTime(confirmed.confirmedAt)}`
                              : ''}
                          </p>
                        </div>
                      </div>
                      {!confirmed || changing ? (
                        <AdminButton
                          variant="secondary"
                          disabled={busy}
                          onClick={() => setChanging((v) => !v)}
                          className="min-h-9 px-3 py-1.5 text-xs"
                        >
                          {changing ? 'Done choosing' : 'Change winner'}
                        </AdminButton>
                      ) : null}
                    </div>
                  </div>
                )}

                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#121212]">
                  {info.standings.map((row) => {
                    const isWinner = row.registrationId === effectiveWinnerId;
                    const isSilver = !isWinner && row.position === 2;
                    const isBronze = !isWinner && row.position === 3;
                    return (
                      <div
                        key={row.registrationId}
                        className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${
                          isWinner ? 'bg-amber-500/10' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className={`w-7 font-display text-lg font-bold tabular-nums ${
                            isWinner ? 'text-amber-300' : isSilver ? 'text-zinc-300' : isBronze ? 'text-orange-300' : 'text-zinc-500'
                          }`}>
                            {row.position}
                          </span>
                          <span className="w-12 font-semibold text-[#fb784b] tabular-nums">
                            #{row.trunkNumber ?? '—'}
                          </span>
                          <span className="truncate font-medium text-white">{row.name}</span>
                          {isWinner && <AdminStatusBadge tone="amber">Winner</AdminStatusBadge>}
                          {isSilver && <AdminStatusBadge tone="grey">2nd · Silver</AdminStatusBadge>}
                          {isBronze && <AdminStatusBadge tone="grey">3rd · Bronze</AdminStatusBadge>}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <span className="font-semibold text-white tabular-nums">
                            {row.score} <span className="text-xs font-normal text-zinc-400">{row.scoreLabel}</span>
                          </span>
                          {changing && !isWinner && (
                            <AdminButton
                              variant="secondary"
                              onClick={() => setSelectedId(row.registrationId)}
                              className="min-h-8 px-2.5 py-1 text-xs"
                            >
                              Select
                            </AdminButton>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {info.hasSavedSource && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#141414] px-5 py-3.5 md:px-6">
              <div className="text-xs text-zinc-300 tabular-nums">
                {confirmed && !changing
                  ? `Winner confirmed · ${formatTime(confirmed.confirmedAt)}`
                  : `Selected: #${selectedAthlete?.trunkNumber ?? '—'} ${selectedAthlete?.name || ''}`}
              </div>
              <div className="flex items-center gap-2">
                {confirmed && !changing ? (
                  <AdminButton
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmDialog('UNDO')}
                    className="min-h-9 border border-red-500/30 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    <Undo2 className="size-3.5" aria-hidden="true" /> Undo
                  </AdminButton>
                ) : (
                  <AdminButton
                    variant="primary"
                    disabled={busy || !selectedAthlete}
                    onClick={() => setConfirmDialog('CONFIRM')}
                    className="min-h-9 px-4 py-1.5"
                  >
                    <Crown className="size-3.5" aria-hidden="true" /> Confirm winner
                  </AdminButton>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <AdminConfirmDialog
        isOpen={confirmDialog === 'CONFIRM'}
        title="Confirm Category Winner?"
        message={`Confirm #${selectedAthlete?.trunkNumber ?? '—'} ${selectedAthlete?.name || ''} as the Category Winner for ${division?.categoryName}. This is recorded in the audit log.`}
        confirmLabel="Confirm winner"
        tone="primary"
        busy={busy}
        onConfirm={handleConfirm}
        onCancel={() => setConfirmDialog(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmDialog === 'UNDO'}
        title="Undo confirmed winner?"
        message={`Remove the confirmed Category Winner for ${division?.categoryName}? You can confirm a new winner anytime.`}
        confirmLabel="Undo"
        tone="danger"
        busy={busy}
        onConfirm={handleUndo}
        onCancel={() => setConfirmDialog(null)}
      />
    </>,
    document.body
  );
}
