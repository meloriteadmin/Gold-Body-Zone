import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Crown, Loader2, RotateCcw } from 'lucide-react';
import { AdminPageHeader, AdminStatusBadge, AdminToast, humanizeError } from '../components/admin/AdminUi.jsx';
import { CategoryResultsStack } from '../components/admin/live/CategoryResultsStack.jsx';
import { CategoryRoundButtons } from '../components/admin/live/CategoryRoundModals.jsx';
import { ResetScoringDialog } from '../components/admin/live/JudgingOverview.jsx';
import { GhostButton } from '../components/admin/live/liveUi.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate } from '../utils/formatters.js';

export function JudgingControlRoomFinalsPage() {
  const { competitionId } = useParams();
  const navigate = useNavigate();
  const [dash, setDash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [flashError, setFlashError] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [openModal, setOpenModal] = useState(null);
  const [unsavedHeatId, setUnsavedHeatId] = useState(null);
  const pendingDashRef = useRef(null);

  const isEditingInsideDialog = () => {
    const active = document.activeElement;
    if (!active) return false;
    const tag = active.tagName;
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
    return isInput && Boolean(active.closest('[role="dialog"], [role="alertdialog"]'));
  };

  useEffect(() => {
    const handleFocusOut = () => {
      window.setTimeout(() => {
        if (pendingDashRef.current && !isEditingInsideDialog()) {
          const next = pendingDashRef.current;
          pendingDashRef.current = null;
          setDash(next);
        }
      }, 0);
    };
    document.addEventListener('focusout', handleFocusOut);
    return () => document.removeEventListener('focusout', handleFocusOut);
  }, []);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiClient.fetchLiveDashboard(competitionId);
      if (silent && isEditingInsideDialog()) {
        pendingDashRef.current = data;
      } else {
        pendingDashRef.current = null;
        setDash(data);
      }
      setError('');
    } catch (err) {
      if (!silent) setError(humanizeError(err.message, 'Could not load finals.'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [competitionId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) load({ silent: true });
    }, dash?.openHeat ? 1500 : 5000);
    return () => window.clearInterval(timer);
  }, [load, dash?.openHeat]);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => { setFlash(''); setFlashError(false); }, 3500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const notify = (text, isError = false) => {
    setFlashError(Boolean(isError));
    setFlash(text);
  };

  const run = async (fn, successText) => {
    setBusy(true);
    try {
      await fn();
      if (successText) notify(successText);
      await load({ silent: true });
      return true;
    } catch (err) {
      notify(humanizeError(err.message, 'Action failed.'), true);
      await load({ silent: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openLiveHeat = async (body) => {
    // Competition-level finals heat: omit categoryId so backend creates categoryId = null
    const finalsBody = { ...body, categoryId: null, groupId: null };
    return run(() => apiClient.openLiveHeat(competitionId, finalsBody), 'Form sent to judges’ screens.');
  };

  const closeHeat = (heat, { skipConfirm = false } = {}) => {
    const heatId = heat?.id || heat?.heatId;
    if (!heatId) return;
    if (!skipConfirm && heat.submittedCount < heat.totalJudges) {
      if (!window.confirm(`Only ${heat.submittedCount} of ${heat.totalJudges} judges submitted. Close anyway?`)) return;
    }
    run(() => apiClient.closeLiveHeat(heatId), 'Round closed.');
  };

  const reopenHeat = (heatId) =>
    run(() => apiClient.reopenLiveHeat(heatId), 'Round reopened. Existing submissions are preserved.');

  const cancelHeat = (heatId) =>
    run(() => apiClient.cancelLiveHeat(heatId), 'Round cancelled.');

  const unlockJudgeSheet = (heatId, judgeId) =>
    run(() => apiClient.unlockLiveJudgeSheet(heatId, judgeId), 'Judge sheet reopened.');

  const saveRankingOrder = (heatId, orderedIds, reason) =>
    run(() => apiClient.setLiveRanking(competitionId, heatId, orderedIds, reason), 'Order updated.');

  const saveRanking = (heatId) =>
    run(() => apiClient.saveRankingResults(competitionId, heatId), 'Ranking results saved.');

  const resetRanking = (heatId) =>
    run(() => apiClient.resetRankingOverrides(competitionId, heatId), 'Ranking reset to judge totals.');

  const saveAdvance = (heatId, ids, opts = {}) =>
    run(
      () => apiClient.setLiveAdvancements(competitionId, heatId, ids, opts),
      opts?.reset ? 'Selection reset to automatic top by votes.' : `${ids.length} participant(s) saved for next round.`
    );

  const confirmChampion = (payload) =>
    run(() => apiClient.confirmOverallChampion(competitionId, payload), 'Overall Champion confirmed.');

  const undoChampion = () =>
    run(() => apiClient.undoOverallChampion(competitionId), 'Overall Champion removed.');

  const handleResetScoring = async () => {
    setResetOpen(false);
    await run(() => apiClient.resetLiveScoring(competitionId), 'Live scoring reset.');
  };

  const competition = dash?.competition;
  const finalsDivision = dash?.finals?.division || null;
  const categoryDivisions = useMemo(
    () => (dash?.round1?.divisions || []).filter((d) => !d.groupId),
    [dash?.round1?.divisions]
  );
  const unconfirmedCount = categoryDivisions.filter((d) => !d.categoryWinner?.registrationId).length;
  const confirmedWinnerIds = useMemo(
    () => new Set(categoryDivisions.map((d) => d.categoryWinner?.registrationId).filter(Boolean)),
    [categoryDivisions]
  );
  const finalsWinnersChanged = useMemo(() => {
    const rounds = finalsDivision?.rounds || [];
    if (rounds.length === 0) return false;
    const latest = rounds[rounds.length - 1];
    const usedIds = new Set(latest.participantIds || []);
    if (usedIds.size !== confirmedWinnerIds.size) return true;
    for (const id of confirmedWinnerIds) {
      if (!usedIds.has(id)) return true;
    }
    return false;
  }, [finalsDivision?.rounds, confirmedWinnerIds]);

  return (
    <div className="ios-slide-enter w-full space-y-5">
      <AdminPageHeader description="Manage check-in, judges and scoring." />
      <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />

      {loading && !dash ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-20">
          <Loader2 className="h-6 w-6 animate-spin text-[#F15A24]" aria-hidden="true" />
        </div>
      ) : error || !dash || !finalsDivision ? (
        <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          {error || 'Could not load finals.'}
        </div>
      ) : (
        <>
          <section className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <Link
                  to={`/admin/judging/${competitionId}`}
                  className="-ml-1 inline-flex items-center gap-1.5 rounded-md p-1 text-xs font-semibold text-zinc-300 transition-colors hover:text-[#fb784b]"
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                  {competition.name}
                </Link>
                <h2 className="mt-2 font-display text-3xl leading-none font-extrabold tracking-wide text-white uppercase sm:text-4xl">
                  All Category Winners
                </h2>
                <p className="mt-2 text-sm text-zinc-400">
                  {competition.name}{competition.eventDate ? ` · ${formatDate(competition.eventDate)}` : ''}
                </p>
              </div>
              <GhostButton
                disabled={busy}
                onClick={() => setResetOpen(true)}
                className="min-h-10 border-red-500/30 text-red-300 hover:border-red-500/60 hover:bg-red-500/10 hover:text-red-200"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset scoring
              </GhostButton>
            </div>
          </section>

          {unconfirmedCount > 0 && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-100">
              <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
              {unconfirmedCount} {unconfirmedCount === 1 ? 'category has' : 'categories have'} no confirmed winner. Only confirmed winners take part in the finals.
            </div>
          )}

          {finalsWinnersChanged && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-100">
              <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
              Category winners changed since this round started.
            </div>
          )}

          <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#1a1a1a]">
            <div className="border-b border-white/[0.08] px-5 py-3.5">
              <h3 className="font-display text-xl font-bold tracking-wide text-white uppercase">
                Category Winners ({confirmedWinnerIds.size} / {categoryDivisions.length})
              </h3>
            </div>
            <div className="divide-y divide-white/[0.06]">
              {categoryDivisions.map((d) => {
                const w = d.categoryWinner;
                return (
                  <div key={d.categoryId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                    <span className="font-semibold text-white">{d.categoryName}</span>
                    {w?.participant ? (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200 tabular-nums">
                          <Crown className="size-4 text-amber-300" aria-hidden="true" />
                          #{w.participant.trunkNumber ?? '—'} {w.participant.participantName}
                        </span>
                        <AdminStatusBadge tone="amber">Confirmed</AdminStatusBadge>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3">
                        <AdminStatusBadge tone="grey">Not confirmed yet</AdminStatusBadge>
                        <Link
                          to={`/admin/judging/${competitionId}/${d.categoryId}`}
                          className="text-xs font-semibold text-[#fb784b] hover:underline"
                        >
                          Confirm winner →
                        </Link>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <CategoryRoundButtons
            competition={competition}
            division={finalsDivision}
            dash={dash}
            busy={busy}
            winnerTileLabel="Overall Champion"
            openModal={openModal}
            onOpenModalChange={setOpenModal}
            onGoCheckIn={() => navigate(`/admin/judging/${competitionId}/check-in`)}
            onOpenHeat={openLiveHeat}
            onCloseHeat={closeHeat}
            onReopenHeat={reopenHeat}
            onCancelHeat={cancelHeat}
            onUnlockJudgeSheet={unlockJudgeSheet}
            onSaveRankingOrder={saveRankingOrder}
            onSaveRanking={saveRanking}
            onResetRanking={resetRanking}
            onConfirmWinner={confirmChampion}
            onUndoWinner={undoChampion}
            onSaveAdvancements={(body) => saveAdvance(body.heatId, body.reset ? [] : body.registrationIds, { reset: body.reset })}
            onUnsavedChange={setUnsavedHeatId}
          />

          <CategoryResultsStack
            division={finalsDivision}
            onOpenModal={(target) => setOpenModal(target)}
            unsavedHeatId={unsavedHeatId}
          />

          <ResetScoringDialog
            isOpen={resetOpen}
            competitionName={competition.name}
            busy={busy}
            onConfirm={handleResetScoring}
            onCancel={() => setResetOpen(false)}
          />
        </>
      )}
    </div>
  );
}
