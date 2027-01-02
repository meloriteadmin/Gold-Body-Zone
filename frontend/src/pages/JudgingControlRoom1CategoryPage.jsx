import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Loader2, RotateCcw } from 'lucide-react';
import { AdminPageHeader, AdminToast, humanizeError } from '../components/admin/AdminUi.jsx';
import { CategoryResultsStack } from '../components/admin/live/CategoryResultsStack.jsx';
import { CategoryRoundButtons } from '../components/admin/live/CategoryRoundModals.jsx';
import { ResetScoringDialog } from '../components/admin/live/JudgingOverview.jsx';
import { GhostButton } from '../components/admin/live/liveUi.jsx';
import { apiClient } from '../lib/apiClient.js';

export function JudgingControlRoom1CategoryPage() {
  const { competitionId, categoryId } = useParams();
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
      if (!silent) setError(humanizeError(err.message, 'Could not load category.'));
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

  const division = useMemo(
    () => (dash?.round1?.divisions || []).find((d) => d.categoryId === categoryId && !d.groupId) || null,
    [dash, categoryId]
  );
  const category = useMemo(
    () => (dash?.categories || []).find((c) => c.id === categoryId) || null,
    [dash, categoryId]
  );

  const openLiveHeat = async (body) => {
    setBusy(true);
    try {
      await apiClient.openLiveHeat(competitionId, body);
      notify('Form sent to judges’ screens.');
      await load({ silent: true });
      return true;
    } catch (err) {
      const raw = String(err?.message || '');
      const isTechnical =
        !raw
        || /cannot access .* before initialization|is not defined|is not a function|cannot read propert|prisma\.|invocation:|P20\d\d|syntax error/i.test(raw)
        || err?.status >= 500;
      notify(isTechnical ? "Couldn't start the round. Please try again." : humanizeError(raw, "Couldn't start the round. Please try again."), true);
      await load({ silent: true });
      return false;
    } finally {
      setBusy(false);
    }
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
    run(() => apiClient.setLiveRanking(competitionId, heatId, orderedIds, reason), 'Order decided for tied block.');

  const saveRanking = (heatId) =>
    run(() => apiClient.saveRankingResults(competitionId, heatId), 'Ranking results saved.');

  const resetRanking = (heatId) =>
    run(() => apiClient.resetRankingOverrides(competitionId, heatId), 'Ranking reset to judge totals.');

  const confirmWinner = (payload) =>
    run(() => apiClient.confirmCategoryWinner(competitionId, payload), 'Category Winner confirmed.');

  const undoWinner = (catId, groupId = null) =>
    run(() => apiClient.undoCategoryWinner(competitionId, catId, groupId), 'Confirmed winner removed.');

  const saveAdvance = (heatId, ids, opts = {}) =>
    run(
      () => apiClient.setLiveAdvancements(competitionId, heatId, ids, opts),
      opts?.reset ? 'Selection reset to automatic top by votes.' : `${ids.length} participant(s) saved for next round.`
    );

  const handleResetScoring = async () => {
    setResetOpen(false);
    await run(() => apiClient.resetLiveScoring(competitionId), 'Live scoring reset.');
  };

  const competition = dash?.competition;
  const categoryName = division?.categoryName || category?.name || 'Category';
  const readyCount = category?.eligibleCount ?? 0;

  return (
    <div className="ios-slide-enter w-full space-y-5">
      <AdminPageHeader description="Manage check-in, judges and scoring." />
      <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />

      {loading && !dash ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-20">
          <Loader2 className="h-6 w-6 animate-spin text-[#F15A24]" aria-hidden="true" />
        </div>
      ) : error || !dash || !division ? (
        <div className="space-y-4">
          <Link
            to={`/admin/judging/${competitionId}`}
            className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:text-[#fb784b]"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {competition?.name || 'Back to competition'}
          </Link>
          <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            {error || 'Category not found.'}
          </div>
        </div>
      ) : (
        <>
          {/* Header Card */}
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
                  {categoryName}
                </h2>
                <p className="mt-2 text-sm text-zinc-400 tabular-nums">
                  {readyCount} verified and ready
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

          {/* 4 Round Tiles */}
          <CategoryRoundButtons
            competition={competition}
            division={division}
            dash={dash}
            busy={busy}
            showComparisonTile
            openModal={openModal}
            onOpenModalChange={setOpenModal}
            onGoCheckIn={() => navigate(`/admin/judging/${competitionId}/check-in?categoryId=${categoryId}`)}
            onOpenHeat={openLiveHeat}
            onCloseHeat={closeHeat}
            onReopenHeat={reopenHeat}
            onCancelHeat={cancelHeat}
            onUnlockJudgeSheet={unlockJudgeSheet}
            onSaveRankingOrder={saveRankingOrder}
            onSaveRanking={saveRanking}
            onResetRanking={resetRanking}
            onConfirmWinner={confirmWinner}
            onUndoWinner={undoWinner}
            onSaveAdvancements={(body) => saveAdvance(body.heatId, body.reset ? [] : body.registrationIds, { reset: body.reset })}
            onUnsavedChange={setUnsavedHeatId}
          />

          <CategoryResultsStack
            division={division}
            onOpenModal={(target) => setOpenModal(target)}
            unsavedHeatId={unsavedHeatId}
          />

          <ResetScoringDialog
            isOpen={resetOpen}
            competitionName={categoryName}
            busy={busy}
            onConfirm={handleResetScoring}
            onCancel={() => setResetOpen(false)}
          />
        </>
      )}
    </div>
  );
}
