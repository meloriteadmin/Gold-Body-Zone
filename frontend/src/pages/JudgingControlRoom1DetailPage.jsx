import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  Crown,
  History,
  Layers,
  Loader2,
  MapPin,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Trophy,
} from 'lucide-react';
import {
  AdminConfirmDialog,
  AdminPageHeader,
  AdminStatusBadge,
  AdminToast,
  humanizeError,
} from '../components/admin/AdminUi.jsx';
import { FinalResultsSlide } from '../components/admin/live/FinalResultsSlide.jsx';
import { ResetScoringDialog } from '../components/admin/live/JudgingOverview.jsx';
import { RoundRunnerView } from '../components/admin/live/RoundRunnerView.jsx';
import { GhostButton, IosNavBar } from '../components/admin/live/liveUi.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate } from '../utils/formatters.js';

const number = new Intl.NumberFormat('en-IN');

function categoryRoundBadge(division, openHeat) {
  const isLive = openHeat && openHeat.categoryId === division.categoryId;
  if (isLive) {
    return { tone: 'amber', label: `Round ${openHeat.round} live` };
  }
  const rounds = division.rounds || [];
  if (rounds.length > 0) {
    const latest = rounds[rounds.length - 1];
    if (latest.status === 'OPEN') return { tone: 'amber', label: `Round ${latest.round} live` };
    if (latest.status === 'CLOSED') return { tone: 'green', label: `Round ${latest.round} closed` };
  }
  return { tone: 'grey', label: 'Not started' };
}

export function JudgingControlRoom1DetailPage() {
  const { competitionId } = useParams();
  const navigate = useNavigate();
  const [dash, setDash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState('');
  const [flashError, setFlashError] = useState(false);
  const [subView, setSubView] = useState('HUB'); // 'HUB' | 'FINALS' | 'RESULTS' | 'HISTORY' | 'LOG'
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const menuRef = useRef(null);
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
      if (!silent) setError(humanizeError(err.message, 'Failed to load competition.'));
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

  const categoriesById = useMemo(
    () => new Map((dash?.categories || []).map((c) => [c.id, c])),
    [dash]
  );

  const notify = (text, isError = false) => {
    setFlashError(Boolean(isError));
    setFlash(text);
  };

  const handleEndCompetition = async () => {
    setConfirmEndOpen(false);
    if (dash?.openHeat) return notify('Close or cancel the current open form first.', true);
    setBusy(true);
    try {
      await apiClient.toggleCompetitionCompletion(null, competitionId, true);
      notify('Competition moved to History.');
      navigate('/admin/judging');
    } catch (err) {
      notify(humanizeError(err.message, 'Failed to end competition.'), true);
    } finally {
      setBusy(false);
    }
  };

  const handleResetScoring = async () => {
    setConfirmResetOpen(false);
    setBusy(true);
    try {
      await apiClient.resetLiveScoring(competitionId);
      notify('Live scoring reset.');
      await load({ silent: true });
    } catch (err) {
      notify(humanizeError(err.message, 'Failed to reset scoring.'), true);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !dash) {
    return (
      <div className="w-full space-y-6">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-24">
          <Loader2 className="h-7 w-7 animate-spin text-[#F15A24]" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (!dash) {
    return (
      <div className="w-full space-y-4">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <Link to="/admin/judging" className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-[#fb784b]">
          <ArrowLeft className="size-4" aria-hidden="true" /> All competitions
        </Link>
        <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          {error || 'Unable to load competition.'}
        </div>
      </div>
    );
  }

  const { competition, judges, openHeat, categories, round1, round2, overallTitleAwards = [], titleAwards = [] } = dash;
  const divisions = round1.divisions.filter((division) => !division.groupId);
  const present = categories.reduce((total, category) => total + category.verifiedCount, 0);
  const ready = categories.reduce((total, category) => total + category.eligibleCount, 0);
  const stats = [
    { label: 'Categories', value: divisions.length },
    { label: 'Checked in', value: present },
    { label: 'Ready to judge', value: ready },
    { label: 'Assigned judges', value: judges.length },
  ];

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

  if (subView === 'FINALS') {
    return (
      <div className="w-full space-y-5">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />
        <RoundRunnerView
          scope="FINALS"
          competition={competition}
          dash={dash}
          busy={busy}
          onBack={() => setSubView('HUB')}
          onGoResults={() => setSubView('RESULTS')}
          onOpenHeat={(body) => run(() => apiClient.openLiveHeat(competition.id, body), 'Form sent to judges’ screens.')}
          onCloseHeat={(heat) => run(() => apiClient.closeLiveHeat(heat.id || heat.heatId), 'Form closed.')}
          onReopenHeat={(heatId) => run(() => apiClient.reopenLiveHeat(heatId), 'Round reopened.')}
          onCancelHeat={(heat) => run(() => apiClient.cancelLiveHeat(heat.id || heat.heatId), 'Form cancelled.')}
          onUnlockSheet={(heatId, judgeId) => run(() => apiClient.unlockLiveJudgeSubmission(heatId, judgeId), 'Judge sheet reopened.')}
          onAdvance={(heatId, ids, opts = {}) => run(() => apiClient.setLiveAdvancements(competition.id, heatId, ids, opts), 'Selection saved.')}
          onSaveVoteTotals={(heatId, totals, reason, title = null) => run(() => apiClient.setLiveVoteTotals(competition.id, heatId, totals, reason, title), 'Adjusted votes saved.')}
          onSaveRanking={(heatId, ids, reason) => run(() => apiClient.setLiveRanking(competition.id, heatId, ids, reason), 'Ranking saved.')}
          onSaveTitleAwards={(awards) => run(() => apiClient.setLiveTitleAwards(competition.id, awards), 'Winners saved.')}
          actionError={flashError ? flash : ''}
        />
      </div>
    );
  }

  if (subView === 'RESULTS') {
    return (
      <div className="w-full space-y-5">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <FinalResultsSlide dash={dash} onBack={() => setSubView('HUB')} />
      </div>
    );
  }

  if (subView === 'HISTORY') {
    return (
      <div className="ios-slide-enter w-full space-y-5">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <IosNavBar backLabel={competition.name} onBack={() => setSubView('HUB')} title="Form History" subtitle="Every round sent to judges, newest first." />
        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e]">
          {(dash.heats || []).length === 0 ? (
            <p className="p-8 text-center text-xs text-zinc-500">No forms sent yet.</p>
          ) : (
            dash.heats.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div>
                  <p className="font-semibold text-white">{h.label || `Round ${h.round}`}</p>
                  <p className="text-xs text-zinc-400">{h.submittedCount}/{h.totalJudges} submitted</p>
                </div>
                <AdminStatusBadge tone={h.status === 'OPEN' ? 'amber' : h.status === 'CLOSED' ? 'green' : 'grey'}>
                  {h.status === 'OPEN' ? 'Live' : h.status === 'CLOSED' ? 'Closed' : 'Cancelled'}
                </AdminStatusBadge>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (subView === 'LOG') {
    return (
      <div className="ios-slide-enter w-full space-y-5">
        <AdminPageHeader description="Manage check-in, judges and scoring." />
        <IosNavBar backLabel={competition.name} onBack={() => setSubView('HUB')} title="Decisions Log" subtitle="Audit trail of scoring edits and winner decisions." />
        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e]">
          {(dash.decisionLog || []).length === 0 ? (
            <p className="p-8 text-center text-xs text-zinc-500">No decisions recorded yet.</p>
          ) : (
            [...dash.decisionLog].reverse().map((entry, idx) => (
              <div key={`${entry.at || idx}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <span className="font-semibold text-white">{entry.action || 'Decision'}</span>
                <span className="text-zinc-400">{entry.at ? new Date(entry.at).toLocaleString() : '—'}</span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="ios-slide-enter w-full space-y-7 sm:space-y-9">
      <AdminPageHeader description="Manage check-in, judges and scoring." />
      <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />

      {/* Header Card */}
      <section className="rounded-2xl border border-white/10 bg-[#1a1a1a]">
        <div className="flex flex-wrap items-end justify-between gap-4 rounded-t-2xl bg-gradient-to-br from-[#F15A24]/8 via-transparent to-transparent p-4 sm:p-6 lg:flex-nowrap">
          <div className="min-w-0">
            <Link to="/admin/judging" className="-ml-1 inline-flex items-center gap-1.5 rounded-md p-1 text-xs font-semibold text-zinc-300 hover:text-[#fb784b]">
              <ArrowLeft className="size-4" aria-hidden="true" /> All competitions
            </Link>
            <h2 className="mt-2 font-display text-4xl leading-none font-extrabold tracking-wide text-white uppercase sm:text-5xl">
              {competition.name}
            </h2>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-4 text-[#fb784b]" aria-hidden="true" />
                {competition.eventDate ? formatDate(competition.eventDate) : 'Date to be set'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-4 text-[#fb784b]" aria-hidden="true" />
                {competition.venue || 'Venue to be set'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
            <Link
              to={`/admin/judging/${competitionId}/finals`}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:border-amber-400/60 hover:bg-amber-500/20"
            >
              <Trophy className="size-3.5 text-amber-300" aria-hidden="true" />
              <span>All Category Winners</span>
              <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-100 tabular-nums">
                {dash?.finals?.confirmedCategoryWinnersCount ?? 0} / {dash?.finals?.totalCategoriesCount ?? (dash?.categories?.length || 0)} confirmed
              </span>
            </Link>
            <GhostButton onClick={() => load()} disabled={loading} className="min-h-10">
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
                <div role="menu" className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-white/15 bg-[#1b1b1b] py-1.5 shadow-2xl">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); setSubView('FINALS'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <Crown className="size-4 text-[#fb784b]" aria-hidden="true" /> Finals
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); setSubView('RESULTS'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <Trophy className="size-4 text-[#fb784b]" aria-hidden="true" /> Results
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); setSubView('HISTORY'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <History className="size-4 text-zinc-400" aria-hidden="true" /> Form history
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); setSubView('LOG'); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.06] hover:text-white"
                  >
                    <ScrollText className="size-4 text-zinc-400" aria-hidden="true" /> Decisions log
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
                    <CheckCircle2 className="size-4 text-zinc-400" aria-hidden="true" /> End competition
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    onClick={() => { setMenuOpen(false); setConfirmResetOpen(true); }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-red-300 hover:bg-red-500/10 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RotateCcw className="size-4 text-red-400" aria-hidden="true" /> Reset scoring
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
        <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5">
          <span className="flex min-w-0 items-center gap-3">
            <Activity className="size-5 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              <span className="block text-xs font-bold text-amber-300">Live on judges’ screens</span>
              <span className="mt-1 block text-sm font-bold text-white">
                {openHeat.label} · {openHeat.submittedCount}/{openHeat.totalJudges} submitted
              </span>
            </span>
          </span>
        </div>
      )}

      {/* Category judging — 4-column responsive grid */}
      <section className="min-w-0">
        <h3 className="mb-4 font-display text-2xl font-bold tracking-wide text-white uppercase sm:text-3xl">
          Category judging
        </h3>
        {divisions.length ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {divisions.map((division) => {
              const category = categoriesById.get(division.categoryId);
              const badge = categoryRoundBadge(division, openHeat);
              return (
                <Link
                  key={division.divisionKey}
                  to={`/admin/judging/${competition.id}/${division.categoryId}`}
                  className="group min-w-0 rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 text-left transition-colors hover:border-[#F15A24]/55 hover:bg-[#202020] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F15A24] sm:p-5"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 font-display text-xl font-bold leading-tight text-white">
                      <Layers className="size-4 shrink-0 text-[#fb784b]" aria-hidden="true" />
                      <span className="truncate">{division.categoryName}</span>
                    </span>
                    <ArrowUpRight className="size-4 shrink-0 text-zinc-500 group-hover:text-[#fb784b]" aria-hidden="true" />
                  </span>
                  <span className="mt-2.5 block">
                    <AdminStatusBadge tone={badge.tone}>{badge.label}</AdminStatusBadge>
                  </span>
                  <span className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
                    <span>
                      <span className="block text-xl font-bold text-white tabular-nums">
                        {number.format(category?.eligibleCount ?? 0)}
                      </span>
                      <span className="text-xs text-zinc-400">Ready</span>
                    </span>
                    <span>
                      <span className="block text-xl font-bold text-white tabular-nums">
                        {number.format(category?.unverifiedCount ?? 0)}
                      </span>
                      <span className="text-xs text-zinc-400">No trunk number</span>
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-white/15 bg-[#1a1a1a] p-5 text-sm text-zinc-400">
            Add categories in Competitions to start judging.
          </p>
        )}
      </section>

      <AdminConfirmDialog
        isOpen={confirmEndOpen}
        title="End competition?"
        message={`End "${competition.name}" and move it to History?`}
        confirmLabel="End competition"
        tone="primary"
        busy={busy}
        onConfirm={handleEndCompetition}
        onCancel={() => setConfirmEndOpen(false)}
      />

      <ResetScoringDialog
        isOpen={confirmResetOpen}
        competitionName={competition.name}
        busy={busy}
        onConfirm={handleResetScoring}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
