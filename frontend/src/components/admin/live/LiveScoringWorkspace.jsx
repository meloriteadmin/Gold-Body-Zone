import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Crown,
  Gavel,
  Hash,
  History,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Trophy,
  Vote,
} from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { formatDate } from '../../../utils/formatters.js';
import { CheckInSlide } from './CheckInSlide.jsx';
import { LiveJudgesPanel } from './LiveJudgesPanel.jsx';
import { RoundRunnerView } from './RoundRunnerView.jsx';
import { TrunkRangesSlide } from './TrunkRangesSlide.jsx';
import {
  Banner,
  GhostButton,
  IosGroupedSection,
  IosNavBar,
  IosRow,
  SectionCard,
  TrunkBadge,
  participantLabel,
} from './liveUi.jsx';

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function FinalResultsSlide({ dash, onBack }) {
  const { competition, round1, round2, overallTitleAwards = [], titleAwards = [] } = dash;
  const displayAwards = overallTitleAwards.length ? overallTitleAwards : titleAwards;
  const qualified = round1.divisions.filter(
    (d) => d.qualifiers.length || d.placements?.length || d.categoryTitleAwards?.length
  );

  return (
    <div id="live-final-results" className="ios-slide-enter space-y-4">
      <div className="print:hidden">
        <IosNavBar
          backLabel={competition.name}
          onBack={onBack}
          title="Final Results"
          subtitle="Printable summary of titles, finals ranking, and category prizes."
          right={(
            <GhostButton onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print
            </GhostButton>
          )}
        />
      </div>

      <SectionCard
        title={`${competition.name} — Official Results`}
        subtitle={`${competition.venue || ''} ${competition.eventDate ? `· ${formatDate(competition.eventDate)}` : ''}`}
        icon={Trophy}
      >
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Overall Titles</p>
            {displayAwards.length === 0 ? (
              <p className="text-xs text-zinc-500">No overall titles awarded yet.</p>
            ) : (
              <div className="space-y-2">
                {displayAwards.map((a, idx) => (
                  <div
                    key={`${a.categoryId || 'ALL'}:${a.title}`}
                    className={`flex items-center gap-3 rounded-2xl border p-3.5 ${
                      idx === 0
                        ? 'border-[#F15A24]/50 bg-[#F15A24]/10'
                        : 'border-white/10 bg-[#1c1c1e]'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                        idx === 0 ? 'bg-[#F15A24] text-white' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {ordinal(idx + 1)}
                    </div>
                    {a.participant?.trunkNumber != null && <TrunkBadge value={a.participant.trunkNumber} size="sm" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">{a.participant ? a.participant.participantName : 'Removed participant'}</p>
                      <p className="truncate text-[11px] text-zinc-400">{a.participant?.gymName || '—'} · {a.participant?.categoryName || '—'}</p>
                    </div>
                    <span className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-bold uppercase ${idx === 0 ? 'bg-[#F15A24]/20 text-[#F15A24]' : 'bg-emerald-500/15 text-emerald-300'}`}>
                      {a.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Finals Ranking</p>
            {!round2?.results ? (
              <p className="text-xs text-zinc-500">No Finals ranking round completed yet.</p>
            ) : (
              <ol className="space-y-1.5">
                {round2.results.rows.map((r) => (
                  <li key={r.registrationId} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#141416] px-3 py-2 text-sm">
                    <span className="w-8 font-display text-xl font-extrabold text-white">{r.position}</span>
                    <TrunkBadge value={r.participant?.trunkNumber} size="sm" />
                    <span className="font-bold text-white">{r.participant?.participantName}</span>
                    <span className="text-xs text-zinc-500">{r.participant?.categoryName} · {r.participant?.gymName}</span>
                    {r.isTied && <span className="ml-auto text-[10px] font-bold text-amber-300">TIED</span>}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Category Winners &amp; Top Performers</p>
            {qualified.length === 0 ? (
              <p className="text-xs text-zinc-500">No category winners confirmed yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {qualified.map((d) => (
                  <div key={d.divisionKey} className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                    <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
                      {d.categoryName}{d.groupName ? ` · ${d.groupName}` : ''}
                    </p>
                    {d.placements?.map((person, index) => (
                      <p key={person.id} className="mt-1 text-sm text-white">
                        <strong>{ordinal(index + 1)} place:</strong> {participantLabel(person)}
                      </p>
                    ))}
                    {d.categoryTitleAwards?.map((a) => (
                      <p key={a.title} className="mt-1 text-xs text-emerald-300">
                        <strong>{a.title}:</strong> {participantLabel(a.participant)}
                      </p>
                    ))}
                    {d.qualifiers.map((q) => (
                      <p key={q.id} className="mt-1 text-sm font-bold text-[#F15A24]">
                        Top Performer: {participantLabel(q)}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

export function LiveScoringWorkspace({ competitionId, competitions = [], onBack }) {
  const [dash, setDash] = useState(null);
  const [boardSummary, setBoardSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  // iOS Slide Stack navigation state
  const [view, setView] = useState('HUB'); // 'HUB' | 'CHECKIN' | 'RANGES' | 'JUDGES' | 'CATEGORY' | 'FINALS' | 'RESULTS' | 'HISTORY' | 'LOG'
  const [selectedDivisionKey, setSelectedDivisionKey] = useState('');
  const [checkInCategoryId, setCheckInCategoryId] = useState('');

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [liveData, boardData] = await Promise.all([
        apiClient.fetchLiveDashboard(competitionId),
        apiClient.fetchCategoryBoard(competitionId).catch(() => null),
      ]);
      setDash(liveData);
      if (boardData) setBoardSummary(boardData.summary);
      setLoadError('');
    } catch (err) {
      if (!silent) setLoadError(err.message || 'Failed to load competition.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [competitionId]);

  useEffect(() => {
    setView('HUB');
    setSelectedDivisionKey('');
    setDash(null);
    load();
  }, [load]);

  // Fast polling while a form is open so auto-reveal appears immediately!
  useEffect(() => {
    const interval = dash?.openHeat ? 1500 : 5000;
    const timer = window.setInterval(() => {
      if (!document.hidden) load({ silent: true });
    }, interval);
    return () => window.clearInterval(timer);
  }, [load, dash?.openHeat]);

  useEffect(() => {
    const refresh = () => load({ silent: true });
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [load]);

  useEffect(() => {
    if (!message || message.tone !== 'success') return undefined;
    const timer = window.setTimeout(() => setMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);

  const notify = (text, isError = false) => setMessage({ text, tone: isError ? 'error' : 'success' });

  const run = async (fn, successText) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (successText) notify(successText);
      await load({ silent: true });
      return true;
    } catch (err) {
      notify(err.message || 'Action failed.', true);
      await load({ silent: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const categoriesById = useMemo(() => new Map((dash?.categories || []).map((c) => [c.id, c])), [dash]);

  if (loading && !dash) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#1c1c1e] py-24">
        <Loader2 className="h-7 w-7 animate-spin text-[#F15A24]" />
      </div>
    );
  }
  if (!dash) {
    return (
      <div className="space-y-3">
        <IosNavBar backLabel="Competitions" onBack={onBack} title="Error" />
        <Banner tone="error">
          {loadError || 'Unable to load.'}{' '}
          <button type="button" className="ml-2 font-bold underline" onClick={() => load()}>Retry</button>
        </Banner>
      </div>
    );
  }

  const { competition, judges, openHeat, categories = [], round1, finals, overallTitleAwards = [] } = dash;

  // Actions
  const openLiveHeat = (body) =>
    run(() => apiClient.openLiveHeat(competition.id, body), 'Form sent to judges’ screens.');
  const closeHeat = (heat) => {
    if (heat.submittedCount < heat.totalJudges) {
      if (!window.confirm(`Only ${heat.submittedCount} of ${heat.totalJudges} judges submitted. Close early and reveal results anyway?`)) return;
    }
    run(() => apiClient.closeLiveHeat(heat.id), 'Form closed. Results shown below.');
  };
  const cancelHeat = (heat) => {
    if (!window.confirm(`Cancel "${heat.label}"? Submitted sheets will be discarded.`)) return;
    run(() => apiClient.cancelLiveHeat(heat.id), 'Form cancelled.');
  };
  const unlockSheet = (heatId, judge) => {
    if (!window.confirm(`Reopen ${judge.name}'s sheet? They will need to submit again.`)) return;
    run(() => apiClient.unlockLiveJudgeSheet(heatId, judge.id), `${judge.name} can now edit & submit again.`);
  };
  const saveAdvance = (heatId, ids) =>
    run(() => apiClient.setLiveAdvancements(competition.id, heatId, ids), `${ids.length} participant(s) saved for next round.`);
  const saveVoteTotals = (heatId, totals, reason, title = null) =>
    run(() => apiClient.setLiveVoteTotals(competition.id, heatId, totals, reason, title), 'Adjusted votes saved.');
  const saveRanking = (heatId, orderedIds, reason) =>
    run(() => apiClient.setLiveRanking(competition.id, heatId, orderedIds, reason), 'Ranking order saved.');
  const saveQualify = (division, ids) =>
    run(
      () => apiClient.setLiveQualifiers(competition.id, { categoryId: division.categoryId, groupId: division.groupId || undefined, registrationIds: ids }),
      ids.length ? `${division.categoryName}: ${ids.length} Top Performer(s) confirmed for Finals.` : `${division.categoryName}: Top Performer cleared.`
    );
  const savePlacements = (division, ids) =>
    run(
      () => apiClient.setCategoryPlacements(competition.id, division.categoryId, division.groupId, ids),
      ids.length ? `${division.categoryName} places saved.` : `${division.categoryName} places cleared.`
    );
  const saveCategoryPrizesAndTop = (division, placementIds, qualifierIds) =>
    run(async () => {
      await apiClient.setCategoryPlacements(competition.id, division.categoryId, division.groupId, placementIds);
      await apiClient.setLiveQualifiers(competition.id, {
        categoryId: division.categoryId,
        groupId: division.groupId || undefined,
        registrationIds: qualifierIds,
      });
    }, `${division.categoryName}: Prizes & Top Performer saved.`);
  const saveTitleAwards = (awards) =>
    run(() => apiClient.setLiveTitleAwards(competition.id, awards), 'Winners saved.');
  const resetAll = () => {
    const typed = window.prompt(`This deletes ALL live scoring rounds, votes, and titles for "${competition.name}". Participants stay safe.\n\nType RESET to confirm.`);
    if (typed !== 'RESET') return;
    run(() => apiClient.resetLiveScoring(competition.id), 'Live scoring reset.');
  };
  const endCompetition = async () => {
    if (openHeat) return notify('Close or cancel the current open form first.', true);
    if (!window.confirm(`End "${competition.name}" and move it to History?`)) return;
    const ended = await run(() => apiClient.toggleCompetitionCompletion(null, competition.id, true), 'Competition moved to History.');
    if (ended) onBack();
  };

  const openOpenHeatSlide = () => {
    if (!openHeat) return;
    if (openHeat.categoryId) {
      const div = round1.divisions.find((d) => d.categoryId === openHeat.categoryId && (d.groupId || null) === (openHeat.groupId || null));
      if (div) {
        setSelectedDivisionKey(div.divisionKey);
        setView('CATEGORY');
        return;
      }
    }
    setView('FINALS');
  };

  const missingRangesCount = categories.filter((c) => c.trunkStart == null || c.trunkEnd == null).length;
  const verifiedTotal = categories.reduce((s, c) => s + (c.verifiedCount || 0), 0);
  const pendingPayTotal = boardSummary?.pendingPayment ?? categories.reduce((s, c) => s + (c.pendingPaymentCount || 0), 0);
  const activeDivision = round1.divisions.find((d) => d.divisionKey === selectedDivisionKey) || null;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {message && <Banner tone={message.tone} onClose={() => setMessage(null)}>{message.text}</Banner>}

      {/* LEVEL 1: COMPETITION HUB */}
      {view === 'HUB' && (
        <div className="ios-slide-enter space-y-5">
          <IosNavBar
            backLabel="All Competitions"
            onBack={onBack}
            title={competition.name}
            subtitle={`${competition.venue || 'Venue not set'} · ${formatDate(competition.eventDate)}`}
            right={(
              <GhostButton onClick={() => load()} className="min-h-10">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </GhostButton>
            )}
          />

          {openHeat && (
            <button
              type="button"
              onClick={openOpenHeatSlide}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-500/15 p-4 text-left transition-all hover:bg-amber-500/20"
            >
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-400" />
                </span>
                <div>
                  <p className="text-[10px] font-bold tracking-wider text-amber-300 uppercase">Live on Judges’ Screens</p>
                  <p className="text-sm font-bold text-white">{openHeat.label} ({openHeat.submittedCount}/{openHeat.totalJudges} submitted)</p>
                </div>
              </div>
              <span className="shrink-0 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-black">Open ›</span>
            </button>
          )}

          <IosGroupedSection title="1. Check-in & Setup">
            <IosRow
              icon={ClipboardCheck}
              iconTone="emerald"
              title="Check-in & Attendance"
              subtitle="Verify arrivals, confirm pending/failed payments, assign trunk numbers"
              badge={pendingPayTotal > 0 ? `${pendingPayTotal} Need Pay · ${verifiedTotal} Present` : `${verifiedTotal} Present`}
              badgeTone={pendingPayTotal > 0 ? 'amber' : verifiedTotal > 0 ? 'emerald' : 'zinc'}
              onClick={() => { setCheckInCategoryId(''); setView('CHECKIN'); }}
            />
            <IosRow
              icon={Hash}
              iconTone="blue"
              title="Trunk Number Ranges"
              subtitle="Set separate trunk number range for each category"
              badge={missingRangesCount > 0 ? `${missingRangesCount} Missing` : 'All Set'}
              badgeTone={missingRangesCount > 0 ? 'amber' : 'emerald'}
              onClick={() => setView('RANGES')}
            />
            <IosRow
              icon={Gavel}
              iconTone="orange"
              title="Judges & Links"
              subtitle={judges.length ? judges.map((j, i) => `J${i + 1}: ${j.name}`).join(' · ') : 'Add judges and copy their private scoring links'}
              badge={`${judges.length} Judge${judges.length === 1 ? '' : 's'}`}
              badgeTone={judges.length === 0 ? 'amber' : 'blue'}
              onClick={() => setView('JUDGES')}
            />
          </IosGroupedSection>

          <IosGroupedSection
            title="2. Categories (Tap a category to judge verified participants)"
            footer="Only participants marked Verified / Present in Check-in appear inside each category."
          >
            {round1.divisions.filter((d) => !d.groupId).map((d) => {
              const cat = categoriesById.get(d.categoryId);
              const isLive = openHeat && openHeat.categoryId === d.categoryId;
              const badge = isLive
                ? 'Live Now'
                : d.qualifiers.length > 0
                  ? `Top: ${d.qualifiers.map((q) => `#${q.trunkNumber}`).join(', ')}`
                  : d.rounds?.length > 0
                    ? `${d.rounds.length} Round${d.rounds.length === 1 ? '' : 's'}`
                    : 'Not Started';
              const badgeTone = isLive ? 'amber' : d.qualifiers.length > 0 ? 'emerald' : d.rounds?.length > 0 ? 'blue' : 'zinc';
              return (
                <IosRow
                  key={d.divisionKey}
                  icon={Layers}
                  iconTone={d.qualifiers.length > 0 ? 'emerald' : 'orange'}
                  title={d.categoryName}
                  subtitle={`${cat?.eligibleCount || 0} Verified & Ready${cat?.unverifiedCount ? ` · ${cat.unverifiedCount} waiting check-in` : ''}`}
                  badge={badge}
                  badgeTone={badgeTone}
                  onClick={() => {
                    setSelectedDivisionKey(d.divisionKey);
                    setView('CATEGORY');
                  }}
                />
              );
            })}
          </IosGroupedSection>

          <IosGroupedSection title="3. Finals & Results">
            <IosRow
              icon={Crown}
              iconTone="orange"
              title="Finals (Top Performers)"
              subtitle="Category top performers compete here (Elimination, Ranking, Titles)"
              badge={`${finals?.finalists?.length || 0} Finalist${finals?.finalists?.length === 1 ? '' : 's'}`}
              badgeTone={finals?.finalists?.length > 0 ? 'emerald' : 'zinc'}
              onClick={() => setView('FINALS')}
            />
            <IosRow
              icon={Trophy}
              iconTone="amber"
              title="Final Results & Print"
              subtitle="Titles, finals ranking, and all category winners"
              badge={`${overallTitleAwards.length} Title${overallTitleAwards.length === 1 ? '' : 's'}`}
              badgeTone={overallTitleAwards.length > 0 ? 'emerald' : 'zinc'}
              onClick={() => setView('RESULTS')}
            />
          </IosGroupedSection>

          <IosGroupedSection title="Competition Controls">
            <IosRow
              icon={History}
              iconTone="zinc"
              title="Form History"
              subtitle="All judge forms sent in this competition"
              badge={`${dash.heats.length}`}
              onClick={() => setView('HISTORY')}
            />
            <IosRow
              icon={ScrollText}
              iconTone="zinc"
              title="Admin Decisions Log"
              subtitle="Record of vote adjustments, ranking edits, and winners"
              badge={`${dash.decisionLog.length}`}
              onClick={() => setView('LOG')}
            />
            <IosRow
              icon={CheckCircle2}
              iconTone="emerald"
              title="End Competition & Move to History"
              subtitle="Mark this competition finished when all winners are saved"
              onClick={endCompetition}
              disabled={busy || Boolean(openHeat)}
            />
            <IosRow
              icon={RotateCcw}
              iconTone="red"
              title="Reset Scoring Data"
              subtitle="Clear rounds and titles (participants stay intact)"
              onClick={resetAll}
              disabled={busy}
            />
          </IosGroupedSection>
        </div>
      )}

      {/* LEVEL 2: CHECK-IN & ATTENDANCE */}
      {view === 'CHECKIN' && (
        <CheckInSlide
          competition={competition}
          initialCategoryId={checkInCategoryId}
          onBack={() => setView('HUB')}
          onDataChanged={() => load({ silent: true })}
        />
      )}

      {/* LEVEL 2: TRUNK NUMBER RANGES */}
      {view === 'RANGES' && (
        <TrunkRangesSlide
          competition={competition}
          categories={categories}
          onBack={() => setView('HUB')}
          onDataChanged={() => load({ silent: true })}
        />
      )}

      {/* LEVEL 2: JUDGES & LINKS */}
      {view === 'JUDGES' && (
        <div className="ios-slide-enter space-y-4">
          <IosNavBar
            backLabel={competition.name}
            onBack={() => setView('HUB')}
            title="Judges & Links"
            subtitle="Copy or WhatsApp each judge's private scoring link."
          />
          <LiveJudgesPanel
            competition={competition}
            judges={judges}
            competitions={competitions}
            onChanged={() => load({ silent: true })}
            onMessage={notify}
          />
        </div>
      )}

      {/* LEVEL 2: CATEGORY JUDGING */}
      {view === 'CATEGORY' && activeDivision && (
        <RoundRunnerView
          scope="CATEGORY"
          competition={competition}
          category={categoriesById.get(activeDivision.categoryId)}
          division={activeDivision}
          dash={dash}
          busy={busy}
          onBack={() => setView('HUB')}
          onGoCheckIn={() => {
            setCheckInCategoryId(activeDivision.categoryId);
            setView('CHECKIN');
          }}
          onOpenHeat={openLiveHeat}
          onCloseHeat={closeHeat}
          onCancelHeat={cancelHeat}
          onUnlockSheet={unlockSheet}
          onAdvance={saveAdvance}
          onSaveVoteTotals={saveVoteTotals}
          onSaveRanking={saveRanking}
          onQualify={saveQualify}
          onSavePlacements={savePlacements}
          onSaveCategoryPrizes={saveCategoryPrizesAndTop}
          onSaveTitleAwards={saveTitleAwards}
          actionError={message?.tone === 'error' ? message.text : ''}
        />
      )}

      {/* LEVEL 2: FINALS (TOP PERFORMERS) */}
      {view === 'FINALS' && (
        <RoundRunnerView
          scope="FINALS"
          competition={competition}
          dash={dash}
          busy={busy}
          onBack={() => setView('HUB')}
          onGoResults={() => setView('RESULTS')}
          onOpenHeat={openLiveHeat}
          onCloseHeat={closeHeat}
          onCancelHeat={cancelHeat}
          onUnlockSheet={unlockSheet}
          onAdvance={saveAdvance}
          onSaveVoteTotals={saveVoteTotals}
          onSaveRanking={saveRanking}
          onSaveTitleAwards={saveTitleAwards}
          actionError={message?.tone === 'error' ? message.text : ''}
        />
      )}

      {/* LEVEL 2: FINAL RESULTS & PRINT */}
      {view === 'RESULTS' && (
        <FinalResultsSlide dash={dash} onBack={() => setView('HUB')} />
      )}

      {/* LEVEL 2: FORM HISTORY */}
      {view === 'HISTORY' && (
        <div className="ios-slide-enter space-y-4">
          <IosNavBar backLabel={competition.name} onBack={() => setView('HUB')} title="Form History" subtitle="Every round sent to judges, newest first." />
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e] divide-y divide-white/[0.06]">
            {dash.heats.length === 0 ? (
              <p className="p-8 text-center text-xs text-zinc-500">No forms sent yet.</p>
            ) : (
              dash.heats.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center gap-2.5 px-4 py-3 text-xs">
                  <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${h.status === 'OPEN' ? 'bg-amber-500/15 text-amber-300' : h.status === 'CLOSED' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>
                    {h.status}
                  </span>
                  <span className="font-bold text-white">{h.label}</span>
                  <span className="ml-auto text-zinc-400">{h.submittedCount}/{h.totalJudges} sheets · {new Date(h.openedAt).toLocaleTimeString('en-IN')}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* LEVEL 2: ADMIN DECISIONS LOG */}
      {view === 'LOG' && (
        <div className="ios-slide-enter space-y-4">
          <IosNavBar backLabel={competition.name} onBack={() => setView('HUB')} title="Admin Decisions" subtitle="Record of vote adjustments, ranking changes, and winners." />
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e] divide-y divide-white/[0.06]">
            {dash.decisionLog.length === 0 ? (
              <p className="p-8 text-center text-xs text-zinc-500">No admin overrides or winner decisions recorded yet.</p>
            ) : (
              dash.decisionLog.map((entry, idx) => (
                <div key={`${entry.at}-${idx}`} className="px-4 py-3 text-xs text-zinc-200">
                  <strong className="text-white">{String(entry.action || 'Decision').replaceAll('_', ' ')}</strong>
                  <span className="text-zinc-400"> · {new Date(entry.at).toLocaleString('en-IN')}</span>
                  {entry.reason && <span className="text-zinc-300"> · {entry.reason}</span>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
