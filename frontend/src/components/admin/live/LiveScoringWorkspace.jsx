import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Eye,
  History,
  ListOrdered,
  Loader2,
  Lock,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Swords,
  Trash2,
  Trophy,
  Unlock,
  Vote,
  X,
} from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { formatDate } from '../../../utils/formatters.js';
import { LiveJudgesPanel } from './LiveJudgesPanel.jsx';
import {
  Banner,
  GhostButton,
  PrimaryButton,
  SectionCard,
  TitleCombobox,
  TrunkBadge,
  participantLabel,
} from './liveUi.jsx';

const ROUND_TABS = [
  { key: 1, label: 'Round 1 · Form 1', sub: 'Voting / elimination', icon: Vote },
  { key: 2, label: 'Round 2 · Form 2', sub: 'Ranking (no elimination)', icon: ListOrdered },
  { key: 3, label: 'Round 3 · Form 3', sub: 'Titles', icon: Award },
  { key: 4, label: 'Final Results', sub: 'Print / announce', icon: Trophy },
];

const DIVISION_STATUS = {
  NOT_STARTED: { label: 'Not started', cls: 'border-white/15 bg-white/[0.04] text-zinc-400' },
  IN_PROGRESS: { label: 'On judges’ screens', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  RESULTS_READY: { label: 'Results ready', cls: 'border-blue-500/40 bg-blue-500/10 text-blue-300' },
  QUALIFIED: { label: 'Winner sent to Round 2', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
};

// ---------------------------------------------------------------------------
// Start-heat modal (Round 1 main / tie-break)
// ---------------------------------------------------------------------------
function StartFormModal({ config, onClose, onConfirm, busy }) {
  const { title, description, participants = [], showLimit, defaultLimit = 20, groups = [], absentParticipants = [] } = config;
  const [limitMode, setLimitMode] = useState(defaultLimit ? 'custom' : 'none');
  const [limit, setLimit] = useState(defaultLimit ? String(defaultLimit) : '');
  const [groupId, setGroupId] = useState('');
  const [confirmAbsent, setConfirmAbsent] = useState(false);
  const presets = [5, 10, 15, 20];

  const confirm = () => {
    const payload = {};
    if (showLimit) payload.selectionLimit = limitMode === 'none' ? null : Number(limit) || null;
    if (groupId) payload.groupId = groupId;
    if (confirmAbsent) payload.confirmAbsent = true;
    onConfirm(payload);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/10 bg-[#171717] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] p-5">
          <div>
            <p className="text-[10px] font-bold tracking-[0.2em] text-[#F15A24] uppercase">Send form to judges</p>
            <h3 className="font-display text-xl font-extrabold text-white uppercase">{title}</h3>
            {description && <p className="mt-1 text-xs text-zinc-400">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/5 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4 p-5">
          {absentParticipants.length > 0 && <label className="block rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm text-amber-100">
            <strong>{absentParticipants.length} paid participant(s) have no trunk number.</strong> Starting the competition will mark them absent and remove them from judging. Their payment records remain.
            <span className="mt-2 block text-xs">{absentParticipants.slice(0, 6).map((person) => person.participantName).join(', ')}{absentParticipants.length > 6 ? '…' : ''}</span>
            <span className="mt-3 flex items-center gap-2 font-semibold"><input type="checkbox" checked={confirmAbsent} onChange={(event) => setConfirmAbsent(event.target.checked)} className="h-5 w-5 accent-[#F15A24]" /> I checked the line-up. Remove people without a trunk number.</span>
          </label>}
          {groups.length > 0 && (
            <div>
              <p className="mb-1.5 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">Which participants?</p>
              <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className="h-10 w-full rounded-xl border border-white/10 bg-[#222222] px-3 text-sm text-white">
                <option value="">Whole category (all groups)</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>Only group: {g.name} ({g.eligibleCount})</option>
                ))}
              </select>
            </div>
          )}
          {showLimit && (
            <div>
              <p className="mb-1.5 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">How many X marks can each judge give?</p>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((n) => (
                  <button key={n} type="button" onClick={() => { setLimitMode('custom'); setLimit(String(n)); }} className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${limitMode === 'custom' && limit === String(n) ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#222222] text-zinc-300'}`}>
                    Up to {n}
                  </button>
                ))}
                <input
                  type="number"
                  min="1"
                  value={limitMode === 'custom' ? limit : ''}
                  onChange={(e) => { setLimitMode('custom'); setLimit(e.target.value); }}
                  placeholder="Custom (e.g. 25)"
                  className="h-8 w-32 rounded-lg border border-white/10 bg-[#222222] px-2 text-xs text-white"
                />
              </div>
              <p className="mt-1 text-xs text-zinc-300">This controls each judge’s form only. After the form closes, you choose exactly who advances.</p>
            </div>
          )}
          {participants.length > 0 && (
            <div>
              <p className="mb-1.5 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">Trunk numbers on this form ({participants.length})</p>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {participants.map((p) => (
                  <TrunkBadge key={p.id} value={p.trunkNumber} size="sm" />
                ))}
              </div>
            </div>
          )}
          <Banner tone="warn">The form appears immediately on every judge’s screen. Only one form can be open at a time.</Banner>
        </div>
        <div className="flex justify-end gap-2 border-t border-white/[0.08] p-4">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton onClick={confirm} disabled={busy || (absentParticipants.length > 0 && !confirmAbsent) || (showLimit && limitMode === 'custom' && !(Number(limit) >= 1))}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Start on judges’ screens
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Open heat banner
// ---------------------------------------------------------------------------
function OpenHeatPanel({ heat, judges, busy, onClose, onCancel, onUnlock }) {
  if (!heat) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.08] bg-black p-4">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-400">
          <Lock className="h-4 w-4" />
        </span>
        <div>
          <p className="text-sm font-bold text-white">No form is open — judges’ screens are dark / waiting.</p>
          <p className="text-[11px] text-zinc-500">Choose a category below and press “Start Form” to send the next form.</p>
        </div>
      </div>
    );
  }
  const allIn = heat.submittedCount >= heat.totalJudges && heat.totalJudges > 0;
  return (
    <div className={`rounded-2xl border p-4 sm:p-5 ${allIn ? 'border-emerald-500/50 bg-emerald-500/[0.07]' : 'border-amber-500/50 bg-amber-500/[0.07]'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.2em] text-amber-300 uppercase">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" /></span>
            Live on judges’ screens
          </p>
          <h3 className="font-display mt-1 text-2xl font-extrabold text-white uppercase">{heat.label}</h3>
          <p className="text-xs text-zinc-300">
            {heat.participants.length} trunk numbers
            {heat.round === 1 && (heat.selectionLimit ? ` · up to ${heat.selectionLimit} X marks per judge` : ' · no X limit')}
            {heat.round === 3 && ` · titles: ${heat.titles.join(', ')}`}
          </p>
        </div>
        <div className="text-right">
          <p className="font-display text-4xl font-extrabold text-white">
            {heat.submittedCount}<span className="text-xl text-zinc-400">/{heat.totalJudges}</span>
          </p>
          <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">sheets submitted</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {judges.map((j, i) => {
          const sub = heat.submissions.find((s) => s.judgeId === j.id);
          return (
            <span key={j.id} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${sub ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-white/10 bg-black/30 text-zinc-400'}`}>
              {sub ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
              J{i + 1} · {j.name}
              {sub && (
                <button type="button" title="Reopen this judge’s sheet so they can correct it" onClick={() => onUnlock(heat.id, j)} className="ml-1 rounded p-0.5 text-emerald-300 hover:bg-white/10">
                  <Unlock className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <PrimaryButton onClick={() => onClose(heat)} disabled={busy || !allIn} className="px-5 py-3 text-sm">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
          Close &amp; Show Results {allIn ? '' : `(${heat.totalJudges - heat.submittedCount} pending)`}
        </PrimaryButton>
        <GhostButton onClick={() => onCancel(heat)} disabled={busy} className="border-red-500/30 text-red-300">
          <X className="h-4 w-4" /> Cancel this form
        </GhostButton>
      </div>
      <p className="mt-2 text-[10px] text-zinc-400">Closing turns every judge’s screen black and shows the result here.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ROUND 1
// ---------------------------------------------------------------------------
function AdminVoteControls({ heatId, rows, busy, onSave }) {
  const [totals, setTotals] = useState(() => Object.fromEntries(rows.map((row) => [row.registrationId, row.votes])));
  const [reason, setReason] = useState('');
  useEffect(() => { setTotals(Object.fromEntries(rows.map((row) => [row.registrationId, row.votes]))); }, [heatId, rows.map((row) => `${row.registrationId}:${row.votes}`).join(',')]);
  return <details className="mt-4 rounded-xl border border-white/10 bg-[#222222] p-4">
    <summary className="cursor-pointer text-sm font-bold text-white">Admin control: adjust vote totals</summary>
    <p className="mt-2 text-xs text-zinc-300">Judge sheets remain saved. These totals determine the displayed result and are recorded with your reason.</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {rows.map((row) => <label key={row.registrationId} className="flex items-center justify-between gap-3 rounded-lg bg-black/20 p-2 text-sm text-white">
        <span>#{row.participant?.trunkNumber} {row.participant?.participantName} <small className="block text-zinc-400">Judge votes: {row.judgeVotes ?? row.votes}</small></span>
        <input type="number" min="0" max="999" inputMode="numeric" value={totals[row.registrationId] ?? 0} onChange={(event) => setTotals((prev) => ({ ...prev, [row.registrationId]: event.target.value }))} className="h-11 w-20 rounded-lg border border-white/20 bg-[#141414] px-2 text-center text-white" aria-label={`Vote total for trunk ${row.participant?.trunkNumber}`} />
      </label>)}
    </div>
    <label className="mt-3 block text-sm text-white">Reason for change<input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record why you changed the totals" className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#141414] px-3 text-white" /></label>
    <PrimaryButton className="mt-3" disabled={busy || reason.trim().length < 6} onClick={() => onSave(heatId, totals, reason).then((ok) => { if (ok) setReason(''); })}>Save adjusted votes</PrimaryButton>
  </details>;
}

function AdminRankingControls({ heatId, rows, busy, onSave }) {
  const [order, setOrder] = useState(() => rows.map((row) => row.registrationId));
  const [reason, setReason] = useState('');
  useEffect(() => { setOrder(rows.map((row) => row.registrationId)); }, [heatId, rows.map((row) => row.registrationId).join(',')]);
  const byId = new Map(rows.map((row) => [row.registrationId, row]));
  const move = (index, step) => setOrder((prev) => { const next = [...prev]; [next[index], next[index + step]] = [next[index + step], next[index]]; return next; });
  return <details className="mt-4 rounded-xl border border-white/10 bg-[#222222] p-4">
    <summary className="cursor-pointer text-sm font-bold text-white">Admin control: set final ranking</summary>
    <p className="mt-2 text-xs text-zinc-300">Move participants into final order. Judges’ points remain visible. Your reason is recorded.</p>
    <div className="mt-3 space-y-2">{order.map((id, index) => { const row = byId.get(id); return <div key={id} className="flex items-center gap-3 rounded-lg bg-black/20 p-2 text-sm text-white">
      <strong className="w-7">{index + 1}.</strong><span className="flex-1">#{row?.participant?.trunkNumber} {row?.participant?.participantName} <small className="text-zinc-400">· Judge points {row?.total}</small></span>
      <button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="min-h-11 rounded-lg border border-white/20 px-3 disabled:opacity-40" aria-label={`Move ${row?.participant?.participantName} up`}>↑</button>
      <button type="button" disabled={index === order.length - 1} onClick={() => move(index, 1)} className="min-h-11 rounded-lg border border-white/20 px-3 disabled:opacity-40" aria-label={`Move ${row?.participant?.participantName} down`}>↓</button>
    </div>; })}</div>
    <label className="mt-3 block text-sm text-white">Reason for change<input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record why you changed the ranking" className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#141414] px-3 text-white" /></label>
    <PrimaryButton className="mt-3" disabled={busy || reason.trim().length < 6} onClick={() => onSave(heatId, order, reason).then((ok) => { if (ok) setReason(''); })}>Save final ranking</PrimaryButton>
  </details>;
}

function Round1Division({ division, category, judges, openHeat, busy, stage, round2Started, onStart, onTiebreak, onCompare, onQualify, onAdvance, onPlacements, onSaveVoteTotals }) {
  const [expanded, setExpanded] = useState(division.status === 'RESULTS_READY');
  const stageData = division.stages?.[stage - 1];
  const results = stageData?.results;
  const latestResultKey = `${stageData?.rootHeatId || ''}:${results?.tiebreakHeatIds?.length || 0}`;
  const seenResultKey = useRef(latestResultKey);
  useEffect(() => {
    // Auto-open the results as soon as a form (or tie-break) for this category is revealed.
    if (stageData?.rootHeatId && seenResultKey.current !== latestResultKey) setExpanded(true);
    seenResultKey.current = latestResultKey;
  }, [latestResultKey, stageData?.rootHeatId]);
  const suggested = stage === 3
    ? (division.qualifierIds.length ? division.qualifierIds : results?.suggestedQualifierIds || [])
    : (stageData?.decisionSaved ? stageData.advancementIds : results?.rows.slice(0, stageData?.target || 5).map((row) => row.registrationId) || []);
  const [picked, setPicked] = useState(() => new Set(suggested));
  const [comparisonPicked, setComparisonPicked] = useState([]);
  const [places, setPlaces] = useState(() => division.placementIds || []);
  const placeGap = places.some((id, index) => Boolean(id) && index > 0 && !places[index - 1]);
  const duplicatePlace = places.filter(Boolean).length !== new Set(places.filter(Boolean)).size;
  const requiredPlaces = Math.min(3, results?.rows?.length || 0);

  useEffect(() => {
    setPicked(new Set(suggested));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, stageData?.rootHeatId, division.qualifierIds.join(','), (stageData?.advancementIds || []).join(','), stageData?.decisionSaved, results?.tiebreakHeatIds?.length]);

  useEffect(() => { setPlaces(division.placementIds || []); }, [division.placementIds?.join(',')]);

  const currentHeatOpen = openHeat?.round === 1 && openHeat.categoryId === division.categoryId && (openHeat.groupId || null) === (division.groupId || null) &&
    (openHeat.parentHeatId === stageData?.rootHeatId || (!openHeat.isTiebreak && openHeat.label?.includes(`Stage ${stage}`)));
  const stageStatus = currentHeatOpen ? 'IN_PROGRESS' : stage === 3 && division.qualifierIds.length ? 'QUALIFIED' : stageData?.rootHeatId ? 'RESULTS_READY' : 'NOT_STARTED';
  const status = DIVISION_STATUS[stageStatus] || DIVISION_STATUS.NOT_STARTED;
  const eligible = division.groupId
    ? category?.groups?.find((g) => g.id === division.groupId)?.eligibleCount ?? 0
    : category?.eligibleCount ?? 0;
  const missing = division.groupId
    ? category?.groups?.find((g) => g.id === division.groupId)?.missingTrunkCount ?? 0
    : category?.missingTrunkCount ?? 0;
  const measurementMismatch = division.groupId
    ? category?.groups?.find((g) => g.id === division.groupId)?.measurementMismatchCount ?? 0
    : category?.measurementMismatchCount ?? 0;
  const rangeMissing = category?.trunkStart == null || category?.trunkEnd == null;
  const priorStage = stage > 1 ? division.stages?.[stage - 2] : null;
  const readyCount = stage === 1 ? eligible : (priorStage?.advancementIds?.length || 0);
  const startBlocked = rangeMissing || measurementMismatch > 0 || (stage === 1 ? readyCount === 0 : !priorStage?.decisionSaved || Boolean(priorStage?.advanceError) || readyCount === 0);

  const toggle = (id) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else {
        if (stage === 3) next.clear();
        next.add(id);
      }
      return next;
    });
  };

  const pickedIds = [...picked];
  const cutoff = Math.min(stageData?.target || (stage === 1 ? 20 : stage === 2 ? 5 : 1), results?.rows.length || 0);
  const tieGroups = results?.tieGroups || [];
  const qualifierChanged =
    pickedIds.length !== division.qualifierIds.length || pickedIds.some((id) => !division.qualifierIds.includes(id));
  const advancementChanged = !stageData?.decisionSaved || pickedIds.length !== (stageData?.advancementIds || []).length || pickedIds.some((id) => !stageData?.advancementIds?.includes(id));

  return (
    <div className={`rounded-xl border ${stageStatus === 'IN_PROGRESS' ? 'border-amber-500/50' : 'border-white/[0.08]'} bg-[#1b1b1b]`}>
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-xl font-bold text-white">
              {division.categoryName}
              {division.groupName && <span className="text-zinc-400"> · {division.groupName}</span>}
            </p>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${status.cls}`}>{status.label}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {readyCount} {stage === 1 ? 'ready (confirmed, paid, trunk no.)' : `selected from Stage ${stage - 1}`}
            {stage === 1 && missing > 0 && <span className="font-semibold text-amber-400"> · {missing} without trunk number</span>}
            {rangeMissing && <span className="font-semibold text-amber-400"> · Set this category’s trunk range in Check-in</span>}
            {measurementMismatch > 0 && <span className="font-semibold text-amber-400"> · {measurementMismatch} need category or measurement correction in Check-in</span>}
            {stage > 1 && priorStage?.advanceError && <span className="font-semibold text-amber-400"> · Finish Stage {stage - 1} results</span>}
            {division.qualifiers.length > 0 && (
              <span className="text-emerald-400"> · Round 2: {division.qualifiers.map((q) => `#${q.trunkNumber}`).join(', ')}</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {results && (
            <GhostButton onClick={() => setExpanded((v) => !v)}>
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Results
            </GhostButton>
          )}
          <PrimaryButton disabled={busy || Boolean(openHeat) || judges.length === 0 || readyCount === 0 || startBlocked} onClick={() => onStart(division)} title={judges.length === 0 ? 'Create a judge first' : rangeMissing ? 'Set the category trunk range in Check-in first' : measurementMismatch > 0 ? 'Correct participant categories or measurements in Check-in first' : startBlocked ? (stage === 1 ? 'Assign at least one trunk number first' : `Choose who advances from Stage ${stage - 1} first`) : ''}>
            <Play className="h-3.5 w-3.5" /> {results ? `Re-run Stage ${stage}` : `Start Stage ${stage}`}
          </PrimaryButton>
        </div>
      </div>

      {results && expanded && (
        <div className="border-t border-white/[0.06] p-4">
          {tieGroups.length > 0 && (
            <div className="mb-3 space-y-2">
              {tieGroups.map((g) => (
                <div key={g.position} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  <AlertTriangle className="h-4 w-4 text-amber-300" />
                  <span>
                    <strong>Tie at position {g.position}:</strong>{' '}
                    {g.registrationIds.map((id) => `#${results.rows.find((r) => r.registrationId === id)?.participant?.trunkNumber}`).join(', ')} have equal votes.
                  </span>
                  <GhostButton className="ml-auto border-amber-500/40 text-amber-200" disabled={busy || Boolean(openHeat)} onClick={() => onTiebreak(division, g, results)}>
                    <Swords className="h-3.5 w-3.5" /> Compete again (tie-break)
                  </GhostButton>
                </div>
              ))}
              <p className="text-xs text-zinc-300">A comparison is optional. You choose who advances after reviewing the votes.</p>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] font-bold tracking-wider text-zinc-500 uppercase">
                <tr>
                  <th className="px-2 py-2">{stage === 3 ? 'Top performer' : 'Advance'}</th>
                  <th className="px-2 py-2">Compare</th>
                  <th className="px-2 py-2">Pos.</th>
                  <th className="px-2 py-2">Trunk</th>
                  <th className="px-2 py-2">Participant</th>
                  <th className="px-2 py-2 text-center">Judge votes</th>
                  <th className="px-2 py-2 text-center">Final votes</th>
                  <th className="px-2 py-2">Marked by</th>
                  {results.tiebreakHeatIds.length > 0 && <th className="px-2 py-2 text-center">Tie-break votes</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {results.rows.map((row) => (
                  <tr key={row.registrationId} className={row.eliminated ? 'opacity-50' : row.isTied ? 'bg-amber-500/[0.06]' : row.position === 1 ? 'bg-emerald-500/[0.06]' : ''}>
                    <td className="px-2 py-2">
                      <input type="checkbox" checked={picked.has(row.registrationId)} onChange={() => toggle(row.registrationId)} className="h-5 w-5 accent-[#F15A24]" aria-label={`${stage === 3 ? 'Choose top performer' : 'Advance'} trunk ${row.participant?.trunkNumber || 'unknown'}`} />
                    </td>
                    <td className="px-2 py-2"><input type="checkbox" checked={comparisonPicked.includes(row.registrationId)} onChange={() => setComparisonPicked((prev) => prev.includes(row.registrationId) ? prev.filter((id) => id !== row.registrationId) : [...prev, row.registrationId])} className="h-5 w-5 accent-amber-400" aria-label={`Compare trunk ${row.participant?.trunkNumber || 'unknown'}`} /></td>
                    <td className="px-2 py-2 font-display text-lg font-bold text-white">
                      {row.eliminated ? <span className="text-xs font-bold text-red-400">OUT</span> : row.position}
                      {row.isTied && <span className="ml-1 text-[9px] font-bold text-amber-300">TIE</span>}
                    </td>
                    <td className="px-2 py-2"><TrunkBadge value={row.participant?.trunkNumber} size="sm" /></td>
                    <td className="px-2 py-2">
                      <p className="font-bold text-white">{row.participant?.participantName}</p>
                      <p className="text-[10px] text-zinc-500">{row.participant?.gymName} · {row.participant?.district}</p>
                    </td>
                    <td className="px-2 py-2 text-center font-display text-lg font-bold text-zinc-200">{row.judgeVotes}</td>
                    <td className="px-2 py-2 text-center font-display text-xl font-extrabold text-[#F15A24]">{row.votes}</td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-1">
                        {judges.map((j, ji) => (
                          <span key={j.id} title={j.name} className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${row.votedByJudgeIds.includes(j.id) ? 'bg-[#F15A24]/20 text-[#F15A24]' : 'bg-white/[0.04] text-zinc-600'}`}>
                            J{ji + 1}{row.votedByJudgeIds.includes(j.id) ? ' ✕' : ''}
                          </span>
                        ))}
                      </div>
                    </td>
                    {results.tiebreakHeatIds.length > 0 && (
                      <td className="px-2 py-2 text-center text-zinc-300">{row.tiebreaks.filter((v) => v != null).join(' → ') || '—'}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AdminVoteControls heatId={stageData.rootHeatId} rows={results.rows} busy={busy || Boolean(openHeat)} onSave={onSaveVoteTotals} />
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#222222] p-3">
            <p className="flex-1 text-sm text-zinc-200">Want a fresh comparison? Tick any 2 or more boxes in the Compare column and send only them back to the judges.</p>
            <GhostButton disabled={busy || Boolean(openHeat) || comparisonPicked.length < 2} onClick={() => onCompare(stageData.rootHeatId, comparisonPicked, results)}><Swords className="h-4 w-4" /> Compare selected</GhostButton>
          </div>
          {stage < 3 && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/5 p-4">
            <p className="flex-1 text-sm text-white">You selected <strong>{pickedIds.length}</strong> participant(s) for Stage {stage + 1}. Judges’ votes above are guidance; your saved choice controls the next form.</p>
            <PrimaryButton disabled={busy || Boolean(openHeat) || !advancementChanged} onClick={() => onAdvance(stageData.rootHeatId, pickedIds)}><CheckCircle2 className="h-4 w-4" /> Save who advances</PrimaryButton>
          </div>}
          {stage === 3 && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-black/20 p-3">
            <Crown className="h-4 w-4 text-[#F15A24]" />
            <p className="text-xs text-zinc-300">
              Choose one top performer for Round 2. You can choose any Stage 3 participant after reviewing the judges’ votes.
            </p>
            <PrimaryButton className="ml-auto" disabled={busy || (!qualifierChanged && division.qualifierIds.length > 0)} onClick={() => onQualify(division, pickedIds)}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              {pickedIds.length === 0 ? 'Clear top performer' : 'Confirm top performer'}
            </PrimaryButton>
          </div>}
          {stage === 3 && <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-sm font-bold text-white">Category prizes</p>
            <p className="mt-1 text-xs text-zinc-300">Choose {requiredPlaces === 1 ? '1st place' : requiredPlaces === 2 ? '1st and 2nd place' : '1st, 2nd and 3rd place'} from the Stage 3 participants before Round 2.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {[0, 1, 2].map((index) => <label key={index} className="text-sm text-zinc-200">{index + 1}{index === 0 ? 'st' : index === 1 ? 'nd' : 'rd'} place
                <select value={places[index] || ''} onChange={(event) => setPlaces((prev) => { const next = [...prev]; next[index] = event.target.value; if (!event.target.value) next.splice(index + 1); return next; })} disabled={index > 0 && !places[index - 1]} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-white disabled:opacity-50">
                  <option value="">No award</option>
                  {results.rows.filter((row) => row.registrationId === places[index] || !places.includes(row.registrationId)).map((row) => <option key={row.registrationId} value={row.registrationId}>#{row.participant?.trunkNumber} {row.participant?.participantName}</option>)}
                </select>
              </label>)}
            </div>
            <PrimaryButton className="mt-3" disabled={busy || Boolean(openHeat) || placeGap || duplicatePlace || places.filter(Boolean).length !== requiredPlaces} onClick={() => onPlacements(division, places.filter(Boolean))}>Save category places</PrimaryButton>
            {division.placementIds?.length > 0 && <GhostButton className="ml-2" disabled={busy || Boolean(openHeat) || round2Started} onClick={() => { if (window.confirm(`Clear category places for ${division.categoryName}?`)) onPlacements(division, []); }}>Clear places</GhostButton>}
          </div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ROUND 2
// ---------------------------------------------------------------------------
function Round2Panel({ dash, busy, onStart, onTiebreak, onSaveRanking, onCompare }) {
  const { round2, judges, openHeat } = dash;
  const results = round2.results;
  const pendingCategories = dash.round1.divisions.filter((division) => !division.groupId && (dash.categories.find((category) => category.id === division.categoryId)?.eligibleCount || 0) > 0 && (!division.qualifierIds.length || !division.placementIds?.length));
  const [comparisonSelected, setComparisonSelected] = useState([]);
  const toggleComparison = (id) => setComparisonSelected((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  return (
    <div className="space-y-4">
      <SectionCard
        title="Finalists (Round 1 winners)"
        subtitle="Every category winner competes in Round 2. Judges give each trunk number unique numeric points; the highest total ranks first."
        icon={Crown}
        actions={
          <PrimaryButton disabled={busy || Boolean(openHeat) || round2.finalists.length === 0 || pendingCategories.length > 0} onClick={onStart}>
            <Play className="h-3.5 w-3.5" /> {results ? 'Re-run Form 2' : 'Start Form 2 (Ranking)'}
          </PrimaryButton>
        }
      >
        {pendingCategories.length > 0 && <Banner tone="warn">Finish Round 1, save category places, and choose a top performer in: {pendingCategories.map((division) => division.categoryName).join(', ')}.</Banner>}
        {round2.finalists.length === 0 ? (
          <Banner tone="warn">No finalists yet. In Round 1, open each category’s results and press “Confirm for Round 2”.</Banner>
        ) : (
          <div className="flex flex-wrap gap-2">
            {round2.finalists.map((p) => (
              <div key={p.id} className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#1d1d1d] px-3 py-2">
                <TrunkBadge value={p.trunkNumber} size="sm" />
                <div>
                  <p className="text-xs font-bold text-white">{p.participantName}</p>
                  <p className="text-[10px] text-zinc-500">{p.categoryName}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {results && (
        <SectionCard title="Round 2 result" subtitle="Highest total points = first place. Equal totals can compete again (no elimination)." icon={ListOrdered}>
          {results.tieGroups.map((g) => (
            <div key={g.position} className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
              <AlertTriangle className="h-4 w-4 text-amber-300" />
              <span>
                <strong>Same points at position {g.position}:</strong>{' '}
                {g.registrationIds.map((id) => `#${results.rows.find((r) => r.registrationId === id)?.participant?.trunkNumber}`).join(', ')}
              </span>
              <GhostButton className="ml-auto border-amber-500/40 text-amber-200" disabled={busy || Boolean(openHeat)} onClick={() => onTiebreak(g, results)}>
                <Swords className="h-3.5 w-3.5" /> Compete again (Form 2)
              </GhostButton>
            </div>
          ))}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] font-bold tracking-wider text-zinc-500 uppercase">
                <tr>
                  <th className="px-2 py-2">Compare</th>
                  <th className="px-2 py-2">Position</th>
                  <th className="px-2 py-2">Trunk</th>
                  <th className="px-2 py-2">Participant</th>
                  <th className="px-2 py-2">Category</th>
                  {judges.map((j, i) => (
                    <th key={j.id} className="px-2 py-2 text-center" title={j.name}>
                      <span className="inline-block rounded bg-[#F15A24]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F15A24]">J{i + 1}</span>
                      <span className="mt-0.5 block max-w-[96px] truncate text-[10px] font-semibold text-zinc-300 normal-case mx-auto">{j.name}</span>
                    </th>
                  ))}
                  <th className="px-2 py-2 text-center">Total</th>
                  {results.tiebreakHeatIds.length > 0 && <th className="px-2 py-2 text-center">Tie-break</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {results.rows.map((row) => (
                  <tr key={row.registrationId} className={row.isTied ? 'bg-amber-500/[0.06]' : row.position === 1 ? 'bg-emerald-500/[0.06]' : ''}>
                    <td className="px-2 py-2"><input type="checkbox" checked={comparisonSelected.includes(row.registrationId)} onChange={() => toggleComparison(row.registrationId)} className="h-5 w-5 accent-[#F15A24]" aria-label={`Compare trunk ${row.participant?.trunkNumber}`} /></td>
                    <td className="px-2 py-2 font-display text-xl font-extrabold text-white">
                      {row.position}{row.isTied && <span className="ml-1 text-[9px] text-amber-300">TIE</span>}
                    </td>
                    <td className="px-2 py-2"><TrunkBadge value={row.participant?.trunkNumber} size="sm" /></td>
                    <td className="px-2 py-2 font-bold text-white">{row.participant?.participantName}</td>
                    <td className="px-2 py-2 text-zinc-400">{row.participant?.categoryName}</td>
                    {judges.map((j) => (
                      <td key={j.id} className="px-2 py-2 text-center text-zinc-300">{row.ranksByJudge[j.id] ?? '—'}</td>
                    ))}
                    <td className="px-2 py-2 text-center font-display text-lg font-bold text-[#F15A24]">{row.total}</td>
                    {results.tiebreakHeatIds.length > 0 && (
                      <td className="px-2 py-2 text-center text-zinc-300">{row.tiebreaks.filter((v) => v != null).join(' → ') || '—'}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#222222] p-3"><p className="flex-1 text-sm text-zinc-200">Select any two or more participants above for another judge comparison.</p><GhostButton disabled={busy || Boolean(openHeat) || comparisonSelected.length < 2} onClick={() => onCompare(comparisonSelected, results)}><Swords className="h-4 w-4" /> Compare selected</GhostButton></div>
          <AdminRankingControls heatId={round2.rootHeatId} rows={results.rows} busy={busy || Boolean(openHeat)} onSave={onSaveRanking} />
        </SectionCard>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ROUND 3
// ---------------------------------------------------------------------------
function Round3Panel({ dash, busy, onStartForm3, onTitleTiebreak, onSaveAwards, onSaveVoteTotals }) {
  const { round2, round3, titleAwards, standardTitles, openHeat, judges = [] } = dash;
  const [formTitle, setFormTitle] = useState('');
  const [winnerChoices, setWinnerChoices] = useState({});
  const awardedTitles = useMemo(
    () => new Set(titleAwards.map((award) => award.title.toLowerCase())),
    [titleAwards]
  );
  const completedTitles = useMemo(
    () => [...round3.titleResults.map((r) => r.title), ...titleAwards.map((a) => a.title)],
    [round3.titleResults, titleAwards]
  );
  const activeTitle = completedTitles.some((t) => t.toLowerCase() === formTitle.toLowerCase()) ? '' : formTitle;
  const pendingResults = round3.titleResults.filter((result) => !awardedTitles.has(result.title.toLowerCase()));
  const winnerIds = useMemo(() => new Set(titleAwards.filter((award) => award.excludeFromFutureTitles).map((award) => award.registrationId)), [titleAwards]);
  const [allowRepeatTitle, setAllowRepeatTitle] = useState({});

  const rankedPool = useMemo(
    () => round2.results?.rows.map((row) => row.participant).filter(Boolean) || round2.finalists || [],
    [round2]
  );
  const remaining = useMemo(
    () => rankedPool.filter((person) => !winnerIds.has(person.id)),
    [rankedPool, winnerIds]
  );

  const [selectedIds, setSelectedIds] = useState(() => remaining.slice(0, 5).map((p) => p.id));

  useEffect(() => {
    const remainingIdSet = new Set(remaining.map((p) => p.id));
    setSelectedIds((prev) => {
      const kept = prev.filter((id) => remainingIdSet.has(id));
      if (kept.length > 0) return kept;
      return remaining.slice(0, 5).map((p) => p.id);
    });
  }, [remaining]);

  const toggleParticipant = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const confirmWinner = async (result, registrationId) => {
    const awards = [
      ...titleAwards.map((award) => ({ title: award.title, registrationId: award.registrationId, excludeFromFutureTitles: award.excludeFromFutureTitles })),
      { title: result.title, registrationId, excludeFromFutureTitles: !allowRepeatTitle[result.title] },
    ];
    if (await onSaveAwards(awards)) {
      setFormTitle('');
    }
  };

  const removeAward = async (titleToRemove) => {
    if (!window.confirm(`Remove awarded title "${titleToRemove}"?`)) return;
    const awards = titleAwards
      .filter((award) => award.title.toLowerCase() !== titleToRemove.toLowerCase())
      .map((award) => ({ title: award.title, registrationId: award.registrationId, excludeFromFutureTitles: award.excludeFromFutureTitles }));
    await onSaveAwards(awards);
  };

  const startVote = async () => {
    if (!activeTitle || selectedIds.length === 0) return;
    const ok = await onStartForm3([activeTitle], selectedIds);
    if (ok) setFormTitle('');
  };

  const excludedWinners = titleAwards.filter((award) => award.excludeFromFutureTitles);
  const judgeIndexById = useMemo(() => new Map(judges.map((j, i) => [j.id, `J${i + 1}`])), [judges]);

  return (
    <div className="space-y-4">
      {!round2.results && <Banner tone="warn">Finish and reveal the Round 2 ranking before opening title votes.</Banner>}
      {pendingResults.length > 0 && (
        <SectionCard
          title="Confirm voted title winner"
          subtitle="Judges have submitted votes. Review the votes and confirm the winner to unlock the next title."
          icon={Crown}
          className="border-amber-500/40 bg-amber-500/[0.04]"
        >
          <div className="space-y-3">
            {pendingResults.map((t) => {
              const winnerPerson = t.winnerParticipant || t.votes.find((v) => v.registrationId === t.winnerId)?.participant;
              return (
                <div key={t.title} className="rounded-xl border border-white/10 bg-[#181818] p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold tracking-wider text-[#F15A24] uppercase">Title voted</p>
                      <h4 className="font-display text-xl font-extrabold text-white uppercase">{t.title}</h4>
                    </div>
                    {t.winnerId && <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-300">Winner decided</span>}
                    {t.isTied && <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-bold text-amber-300">Tie — re-vote needed</span>}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {t.votes.map((v) => (
                      <div key={v.registrationId} className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${v.registrationId === t.winnerId ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100' : 'border-white/10 bg-white/[0.03] text-zinc-300'}`}>
                        <TrunkBadge value={v.participant?.trunkNumber} size="sm" />
                        <div>
                          <p className="font-bold text-white">{v.participant?.participantName || 'Finalist'}</p>
                          <p className="text-[10px] text-zinc-400">
                            <strong className="text-[#F15A24]">{v.votes}</strong> final vote{v.votes === 1 ? '' : 's'}{v.judgeVotes !== v.votes ? ` · ${v.judgeVotes} judge votes` : ''}
                            {v.votedByJudgeIds?.length > 0 && ` (${v.votedByJudgeIds.map((jid) => judgeIndexById.get(jid) || 'J').join(', ')})`}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <AdminVoteControls heatId={t.rootHeatId} rows={t.votes} busy={busy || Boolean(openHeat)} onSave={onSaveVoteTotals} />
                  {t.tiebreaks?.length > 0 && (
                    <div className="mt-3 rounded-lg border border-purple-500/25 bg-purple-500/10 p-2.5">
                      <p className="mb-1.5 font-bold text-purple-200">Tie-break votes</p>
                      <div className="flex flex-wrap gap-1.5">
                        {t.tiebreaks[t.tiebreaks.length - 1].votes.map((vote) => (
                          <span key={vote.registrationId} className="rounded bg-black/30 px-2 py-1 text-purple-100">
                            #{vote.participant?.trunkNumber} {vote.participant?.participantName || ''}: <strong>{vote.votes}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {t.isTied && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                      <span className="text-amber-100">Equal top votes. Send only the tied trunk numbers back to judges.</span>
                      <PrimaryButton disabled={busy || Boolean(openHeat)} onClick={() => onTitleTiebreak(t)}>
                        <Swords className="h-3.5 w-3.5" /> Start tie-break vote
                      </PrimaryButton>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <label className="min-w-44 flex-1 text-sm font-semibold text-white">Admin’s title winner
                      <select value={winnerChoices[t.title] ?? t.winnerId ?? ''} onChange={(event) => setWinnerChoices((prev) => ({ ...prev, [t.title]: event.target.value }))} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-white">
                        <option value="">Choose a participant</option>
                        {t.votes.map((vote) => <option key={vote.registrationId} value={vote.registrationId}>#{vote.participant?.trunkNumber} {vote.participant?.participantName} · {vote.votes} votes</option>)}
                      </select>
                    </label>
                    <PrimaryButton disabled={busy || Boolean(openHeat) || !(winnerChoices[t.title] ?? t.winnerId)} onClick={() => confirmWinner(t, winnerChoices[t.title] ?? t.winnerId)}><CheckCircle2 className="h-4 w-4" /> Award title</PrimaryButton>
                  </div>
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={Boolean(allowRepeatTitle[t.title])} onChange={(event) => setAllowRepeatTitle((prev) => ({ ...prev, [t.title]: event.target.checked }))} className="h-5 w-5 accent-[#F15A24]" /> Allow this winner to compete for another title</label>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Open a title vote (Form 3)"
        subtitle="1) Pick one title, 2) Choose the competing trunk numbers (Top 5 or remaining), 3) Send to judges."
        icon={Vote}
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div>
            <p className="mb-2 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">1 · Select title</p>
            <TitleCombobox options={standardTitles} exclude={completedTitles} value={activeTitle} placeholder="Search standard titles or type a custom title…" onChange={setFormTitle} />
          </div>
          <div className="flex flex-col rounded-xl border border-white/10 bg-[#141414] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-white">2 · Competing trunks ({selectedIds.length}/{remaining.length})</p>
              {remaining.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {remaining.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds(remaining.slice(0, 5).map((p) => p.id))}
                      className="rounded-lg border border-[#F15A24]/40 bg-[#F15A24]/15 px-2 py-1 text-[10px] font-bold text-[#F15A24] hover:bg-[#F15A24]/25"
                    >
                      Top 5
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedIds(remaining.map((p) => p.id))}
                    className="rounded-lg border border-white/10 bg-white/[0.06] px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:text-white"
                  >
                    All ({remaining.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-zinc-400 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            {remaining.length === 0 ? (
              <p className="mt-3 text-zinc-400">
                {rankedPool.length === 0 ? 'Confirm Round 1 / Round 2 finalists first.' : 'All finalists have received a title.'}
              </p>
            ) : (
              <div className="mt-2.5 flex max-h-48 flex-wrap content-start gap-1.5 overflow-y-auto">
                {remaining.map((person, idx) => {
                  const checked = selectedIds.includes(person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleParticipant(person.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                        checked
                          ? 'border-[#F15A24] bg-[#F15A24]/20 text-white'
                          : 'border-white/10 bg-[#1d1d1d] text-zinc-400 hover:border-white/25 hover:text-zinc-200'
                      }`}
                    >
                      {round2.results && <span className="text-[10px] text-zinc-400">#{idx + 1}</span>}
                      <span>Trunk #{person.trunkNumber}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <p className="mt-auto pt-3 text-[10px] text-zinc-500">Tap trunk numbers to include or exclude them for this title.</p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/30 p-3">
          <div className="text-xs text-zinc-300">
            {pendingResults.length > 0 ? (
              <span className="font-semibold text-amber-300">Confirm the voted winner above before opening the next title.</span>
            ) : !activeTitle ? (
              <span>Select a title on the left to continue.</span>
            ) : selectedIds.length === 0 ? (
              <span className="font-semibold text-amber-300">Select at least one trunk number.</span>
            ) : (
              <span>
                Ready to send <strong className="text-white">{activeTitle}</strong> with <strong className="text-white">{selectedIds.length}</strong> trunk number(s).
              </span>
            )}
          </div>
          <PrimaryButton
            disabled={busy || Boolean(openHeat) || !round2.results || pendingResults.length > 0 || selectedIds.length === 0 || !activeTitle}
            onClick={startVote}
          >
            <Play className="h-3.5 w-3.5" /> Start title vote
          </PrimaryButton>
        </div>

        {excludedWinners.length > 0 && (
          <div className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-xs text-zinc-300">
            <span className="font-bold text-zinc-200">Already awarded (excluded from remaining): </span>
            <span className="text-zinc-400">
              {excludedWinners.map((award) => `#${award.participant?.trunkNumber} ${award.participant?.participantName}`).join(' · ')}
            </span>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Awarded titles" subtitle="A winner stays out of later title votes unless you ticked ‘Allow this winner to compete for another title’." icon={Award}>
        {titleAwards.length === 0 ? (
          <p className="text-xs text-zinc-500">No title awarded yet. Open a title vote above and confirm the winner once judges submit.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {titleAwards.map((award) => (
              <div key={award.title} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-300 uppercase">{award.title}</p>
                  <p className="mt-0.5 truncate text-sm font-bold text-white">#{award.participant?.trunkNumber} · {award.participant?.participantName}</p>
                </div>
                <GhostButton disabled={busy || Boolean(openHeat)} onClick={() => removeAward(award.title)} className="px-2.5 py-1.5 text-[11px]">
                  <Trash2 className="h-3 w-3" /> Undo
                </GhostButton>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FINAL RESULTS
// ---------------------------------------------------------------------------
function FinalResultsPanel({ dash }) {
  const { competition, round1, round2, titleAwards } = dash;
  const qualified = round1.divisions.filter((d) => d.qualifiers.length || d.placements?.length);
  return (
    <div id="live-final-results" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-xs text-zinc-400">Printable summary of all rounds.</p>
        <GhostButton onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print results</GhostButton>
      </div>
      <SectionCard title={`${competition.name} — Results`} subtitle={`${competition.venue || ''} ${competition.eventDate ? `· ${formatDate(competition.eventDate)}` : ''}`} icon={Trophy}>
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Titles</p>
            {titleAwards.length === 0 ? (
              <p className="text-xs text-zinc-500">No titles saved yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {titleAwards.map((a) => (
                  <div key={a.title} className="flex items-center gap-3 rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/5 p-3">
                    <Award className="h-5 w-5 text-[#F15A24]" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">{a.title}</p>
                      <p className="truncate text-sm font-bold text-white">{a.participant ? participantLabel(a.participant) : 'Removed participant'}</p>
                      <p className="text-[10px] text-zinc-500">{a.participant?.gymName} · {a.participant?.categoryName}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Round 2 · Final ranking</p>
            {!round2.results ? (
              <p className="text-xs text-zinc-500">Round 2 not completed yet.</p>
            ) : (
              <ol className="space-y-1.5">
                {round2.results.rows.map((r) => (
                  <li key={r.registrationId} className="flex items-center gap-3 rounded-lg border border-white/[0.06] bg-[#1d1d1d] px-3 py-2 text-sm">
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
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Round 1 · Category prizes and top performers</p>
            {qualified.length === 0 ? (
              <p className="text-xs text-zinc-500">No category winners confirmed yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {qualified.map((d) => (
                  <div key={d.divisionKey} className="rounded-lg border border-white/[0.06] bg-[#1d1d1d] px-3 py-2">
                    <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">{d.categoryName}{d.groupName ? ` · ${d.groupName}` : ''}</p>
                    {d.placements?.map((person, index) => <p key={person.id} className="text-sm text-white"><strong>{index + 1}{index === 0 ? 'st' : index === 1 ? 'nd' : 'rd'} place:</strong> {participantLabel(person)}</p>)}
                    {d.qualifiers.map((q) => (
                      <p key={q.id} className="text-sm font-bold text-[#F15A24]">Top performer for Round 2: {participantLabel(q)}</p>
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

// ---------------------------------------------------------------------------
// WORKSPACE
// ---------------------------------------------------------------------------
export function LiveScoringWorkspace({ competitionId, competitions = [], onBack }) {
  const [dash, setDash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [roundTab, setRoundTab] = useState(1);
  const [round1Stage, setRound1Stage] = useState(1);
  const [selectedDivisionKey, setSelectedDivisionKey] = useState('');
  const [modal, setModal] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const autoTabbed = useRef(false);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const data = await apiClient.fetchLiveDashboard(competitionId);
        setDash(data);
        setLoadError('');
      } catch (err) {
        if (!silent) setLoadError(err.message || 'Failed to load live scoring.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [competitionId]
  );

  useEffect(() => {
    autoTabbed.current = false;
    setDash(null);
    load();
  }, [load]);

  // Silent live refresh (no reload / flicker)
  useEffect(() => {
    const interval = dash?.openHeat ? 2500 : 5000;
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

  useEffect(() => {
    if (!dash || autoTabbed.current) return;
    autoTabbed.current = true;
    setRoundTab(dash.stage === 'ROUND3' ? 3 : dash.stage === 'ROUND2' ? 2 : 1);
  }, [dash]);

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
      <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-24">
        <Loader2 className="h-7 w-7 animate-spin text-[#F15A24]" />
      </div>
    );
  }
  if (!dash) {
    return (
      <div className="space-y-3">
        <GhostButton onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> All competitions</GhostButton>
        <Banner tone="error">{loadError || 'Unable to load.'} <button type="button" className="ml-2 font-bold underline" onClick={() => load()}>Retry</button></Banner>
      </div>
    );
  }

  const { competition, judges, openHeat } = dash;

  // ---- handlers ----
  const startRound1 = (division) => {
    const category = categoriesById.get(division.categoryId);
    const previousIds = round1Stage > 1 ? division.stages?.[round1Stage - 2]?.advancementIds || [] : [];
    setModal({
      title: `Form 1 · Stage ${round1Stage} · ${division.categoryName}${division.groupName ? ` (${division.groupName})` : ''}`,
      description: 'Judges mark X on the trunk numbers they select. Votes are counted per participant.',
      showLimit: round1Stage !== 3,
      defaultLimit: round1Stage === 1 ? 20 : round1Stage === 2 ? 5 : 1,
      participants: previousIds.map((id) => dash.eligibleParticipants.find((person) => person.id === id)).filter(Boolean),
      groups: [],
      absentParticipants: dash.heats.some((heat) => heat.status !== 'CANCELLED') ? [] : dash.absentParticipants,
      onConfirm: (opts) =>
        run(
          () => apiClient.openLiveHeat(competition.id, { round: 1, stage: round1Stage, categoryId: division.categoryId, groupId: division.groupId || undefined, selectionLimit: opts.selectionLimit, confirmAbsent: opts.confirmAbsent }),
          `Form 1 for ${division.categoryName} is now on the judges’ screens.`
        ).then((ok) => ok && setModal(null)),
    });
  };

  const startTiebreak = (round, rootHeatId, group, results, labelText, target = 1) => {
    const participants = group.registrationIds.map((id) => results.rows.find((r) => r.registrationId === id)?.participant).filter(Boolean);
    const crossesCutoff = group.position <= target && group.position + group.registrationIds.length - 1 > target;
    const seats = crossesCutoff ? target - (group.position - 1) : 1;
    setModal({
      title: `Tie-break · ${labelText}`,
      description:
        round === 1
          ? `Only tied participants appear. Judges choose ${seats} trunk number(s) in this re-vote.`
          : 'Only the tied participants appear. Judges score them again; no elimination.',
      showLimit: false,
      defaultLimit: round === 1 ? seats : '',
      participants,
      onConfirm: (opts) =>
        run(
          () => apiClient.openLiveHeat(competition.id, { round, parentHeatId: rootHeatId, participantIds: group.registrationIds, selectionLimit: opts.selectionLimit }),
          'Tie-break form is now on the judges’ screens.'
        ).then((ok) => ok && setModal(null)),
    });
  };

  const startComparison = (round, rootHeatId, ids, results) => {
    const participants = ids.map((id) => results.rows.find((row) => row.registrationId === id)?.participant).filter(Boolean);
    setModal({
      title: `Round ${round} · Compare selected participants`,
      description: 'Judges will see a new form with only these trunk numbers. You will choose the final outcome after they submit.',
      participants,
      showLimit: false,
      defaultLimit: 1,
      onConfirm: () => run(() => apiClient.openLiveHeat(competition.id, { round, parentHeatId: rootHeatId, participantIds: ids, comparison: true, selectionLimit: 1 }), 'Comparison sent to judges.').then((ok) => ok && setModal(null)),
    });
  };

  const closeHeat = (heat) => {
    run(() => apiClient.closeLiveHeat(heat.id), 'Form closed. Judges’ screens are now black. Results are shown below.').then(() => {
      setRoundTab(heat.round);
    });
  };

  const cancelHeat = (heat) => {
    if (!window.confirm(`Cancel "${heat.label}"? All sheets submitted for this form will be discarded.`)) return;
    run(() => apiClient.cancelLiveHeat(heat.id), 'Form cancelled.');
  };

  const unlockSheet = (heatId, judge) => {
    if (!window.confirm(`Reopen ${judge.name}'s sheet? Their submitted marks are removed and they must submit again.`)) return;
    run(() => apiClient.unlockLiveJudgeSheet(heatId, judge.id), `${judge.name} can now submit again.`);
  };

  const qualify = (division, ids) =>
    run(
      () => apiClient.setLiveQualifiers(competition.id, { categoryId: division.categoryId, groupId: division.groupId || undefined, registrationIds: ids }),
      ids.length ? `${division.categoryName}: ${ids.length} participant(s) sent to Round 2.` : `${division.categoryName}: Round 2 selection cleared.`
    );

  const advance = (heatId, ids) => run(() => apiClient.setLiveAdvancements(competition.id, heatId, ids), `${ids.length} participant(s) selected for the next stage.`);
  const savePlacements = (division, ids) => run(() => apiClient.setCategoryPlacements(competition.id, division.categoryId, division.groupId, ids), ids.length ? `${division.categoryName} prizes saved.` : `${division.categoryName} prizes cleared.`);

  const startRound2 = () => {
    const missing = dash.round1.divisions.filter((d) => (categoriesById.get(d.categoryId)?.eligibleCount || 0) > 0 && !d.groupId && (!d.qualifierIds.length || !d.placementIds?.length));
    if (missing.length) return;
    if (!window.confirm(`Start Form 2 with ${dash.round2.finalists.length} top performer(s), one from each category?`)) return;
    run(() => apiClient.openLiveHeat(competition.id, { round: 2 }), 'Form 2 (ranking) is now on the judges’ screens.');
  };

  const startForm3 = (titles, participantIds = []) =>
    run(() => apiClient.openLiveHeat(competition.id, { round: 3, titles, participantIds }), 'Form 3 (titles) is now on the judges’ screens.');

  const startTitleTiebreak = (result) => {
    const trunkNumbers = (result.tieRegistrationIds || [])
      .map((id) => result.votes.find((vote) => vote.registrationId === id)?.participant?.trunkNumber)
      .filter((value) => value != null)
      .join(', ');
    if (!window.confirm(`Approve a tie-break for "${result.title}"? Only tied trunk numbers ${trunkNumbers || 'shown in the result'} will be sent to the judges.`)) return;
    run(
      () => apiClient.openLiveHeat(competition.id, {
        round: 3,
        parentHeatId: result.rootHeatId,
        participantIds: result.tieRegistrationIds,
      }),
      `Title tie-break for "${result.title}" is now on the judges’ screens.`
    );
  };

  const saveAwards = (awards) => run(() => apiClient.setLiveTitleAwards(competition.id, awards), 'Title awards saved.');
  const saveVoteTotals = (heatId, totals, reason) => run(() => apiClient.setLiveVoteTotals(competition.id, heatId, totals, reason), 'Adjusted vote totals saved.');
  const saveRanking = (heatId, orderedIds, reason) => run(() => apiClient.setLiveRanking(competition.id, heatId, orderedIds, reason), 'Final ranking saved.');

  const resetAll = () => {
    const typed = window.prompt(`This deletes ALL live scoring data (forms, votes, qualifiers, titles) for "${competition.name}". Participants are NOT affected.\n\nType RESET to confirm.`);
    if (typed !== 'RESET') return;
    run(() => apiClient.resetLiveScoring(competition.id), 'Live scoring data reset.');
  };
  const endCompetition = async () => {
    if (openHeat) return notify('Close or cancel the current form first.', 'error');
    if (!window.confirm(`End "${competition.name}" and move it to History?`)) return;
    const ended = await run(() => apiClient.toggleCompetitionCompletion(null, competition.id, true), 'Competition moved to History.');
    if (ended) onBack();
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#222222] to-[#171717] p-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <GhostButton onClick={onBack} className="px-2.5" title="All competitions" aria-label="All competitions"><ArrowLeft className="h-4 w-4" /></GhostButton>
          <div>
            <p className="text-[10px] font-bold tracking-[0.2em] text-[#F15A24] uppercase">Live scoring</p>
            <h2 className="font-display text-2xl font-extrabold text-white uppercase">{competition.name}</h2>
            <p className="text-[11px] text-zinc-500">{competition.venue || 'Venue not set'} · {formatDate(competition.eventDate)}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <GhostButton onClick={() => load()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</GhostButton>
          <GhostButton onClick={endCompetition} disabled={busy || Boolean(openHeat)}><CheckCircle2 className="h-3.5 w-3.5" /> End competition</GhostButton>
          <GhostButton onClick={() => setShowHistory((v) => !v)}><History className="h-3.5 w-3.5" /> Form history</GhostButton>
          <GhostButton onClick={resetAll} className="border-red-500/30 text-red-300"><RotateCcw className="h-3.5 w-3.5" /> Reset scoring</GhostButton>
        </div>
      </div>

      {message && <Banner tone={message.tone} onClose={() => setMessage(null)}>{message.text}</Banner>}

      <OpenHeatPanel heat={openHeat} judges={judges} busy={busy} onClose={closeHeat} onCancel={cancelHeat} onUnlock={unlockSheet} />

      <LiveJudgesPanel competition={competition} judges={judges} competitions={competitions} onChanged={() => load({ silent: true })} onMessage={notify} />

      {showHistory && (
        <SectionCard title="Form history" subtitle="Every form sent to judges, newest first." icon={History}>
          {dash.heats.length === 0 ? (
            <p className="text-xs text-zinc-500">No forms yet.</p>
          ) : (
            <div className="space-y-1.5">
              {dash.heats.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.06] bg-[#1d1d1d] px-3 py-2 text-xs">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${h.status === 'OPEN' ? 'bg-amber-500/15 text-amber-300' : h.status === 'CLOSED' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>{h.status}</span>
                  <span className="font-semibold text-white">{h.label}</span>
                  <span className="text-zinc-500">{h.submittedCount}/{h.totalJudges} sheets · {new Date(h.openedAt).toLocaleTimeString('en-IN')}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* Round tabs */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {ROUND_TABS.map((t) => {
          const Icon = t.icon;
          const active = roundTab === t.key;
          return (
            <button key={t.key} type="button" onClick={() => setRoundTab(t.key)} className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all ${active ? 'border-[#F15A24] bg-[#F15A24]/10' : 'border-white/[0.08] bg-[#171717] hover:border-[#F15A24]/40'}`}>
              <Icon className={`h-5 w-5 ${active ? 'text-[#F15A24]' : 'text-zinc-500'}`} />
              <span>
                <span className="block text-xs font-bold text-white">{t.label}</span>
                <span className="block text-[10px] text-zinc-500">{t.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {roundTab === 1 && (
        <SectionCard title="Round 1 · Finish one category at a time" subtitle="Run Stage 1, choose who advances, run Stage 2, choose again, then run Stage 3. Award category places and choose its top performer for Round 2." icon={Vote}>
          <div className="space-y-3">
            {dash.round1.divisions.length > 0 && <label className="block rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/5 p-4 text-sm font-bold text-white">Choose the category to judge
              <select value={selectedDivisionKey || dash.round1.divisions[0].divisionKey} onChange={(event) => { setSelectedDivisionKey(event.target.value); setRound1Stage(1); }} className="mt-2 h-12 w-full rounded-xl border border-white/20 bg-[#222222] px-3 text-base text-white">
                {dash.round1.divisions.map((division) => <option key={division.divisionKey} value={division.divisionKey}>{division.categoryName}{division.groupName ? ` · ${division.groupName}` : ''}{division.qualifierIds.length ? ' · Top performer chosen' : ''}</option>)}
              </select>
              <span className="mt-2 block text-xs font-normal text-zinc-300">Complete all three stages and the category prizes here. Then choose the next category from this list.</span>
            </label>}
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Round 1 elimination stage">
              {[1, 2, 3].map((stage) => <button key={stage} type="button" role="tab" aria-selected={round1Stage === stage} onClick={() => setRound1Stage(stage)} className={`min-h-11 rounded-lg border px-4 py-2 text-sm font-bold ${round1Stage === stage ? 'border-[#F15A24] bg-[#F15A24]/15 text-white' : 'border-white/10 text-zinc-300'}`}>Stage {stage}</button>)}
            </div>
            {dash.round1.divisions.length === 0 && <p className="text-xs text-zinc-500">This competition has no categories.</p>}
            {dash.round1.divisions.filter((division) => division.divisionKey === (selectedDivisionKey || dash.round1.divisions[0]?.divisionKey)).map((d) => (
              <Round1Division
                key={d.divisionKey}
                division={d}
                category={categoriesById.get(d.categoryId)}
                judges={judges}
                openHeat={openHeat}
                busy={busy}
                stage={round1Stage}
                round2Started={dash.heats.some((heat) => heat.round === 2 && heat.status !== 'CANCELLED')}
                onStart={startRound1}
                onTiebreak={(division, group, results) =>
                  startTiebreak(1, division.stages?.[round1Stage - 1]?.rootHeatId, group, results, `${division.categoryName} Stage ${round1Stage} (position ${group.position})`, division.stages?.[round1Stage - 1]?.target || (round1Stage === 1 ? 20 : round1Stage === 2 ? 5 : 1))
                }
                onCompare={(rootHeatId, ids, results) => startComparison(1, rootHeatId, ids, results)}
                onQualify={qualify}
                onAdvance={advance}
                onPlacements={savePlacements}
                onSaveVoteTotals={saveVoteTotals}
              />
            ))}
          </div>
        </SectionCard>
      )}

      {roundTab === 2 && (
        <Round2Panel
          dash={dash}
          busy={busy}
          onStart={startRound2}
          onTiebreak={(group, results) => startTiebreak(2, dash.round2.rootHeatId, group, results, `Round 2 (position ${group.position})`)}
          onSaveRanking={saveRanking}
          onCompare={(ids, results) => startComparison(2, dash.round2.rootHeatId, ids, results)}
        />
      )}

      {roundTab === 3 && (
        <Round3Panel
          dash={dash}
          busy={busy}
          onStartForm3={startForm3}
          onTitleTiebreak={startTitleTiebreak}
          onSaveAwards={saveAwards}
          onSaveVoteTotals={saveVoteTotals}
        />
      )}

      {roundTab === 4 && <FinalResultsPanel dash={dash} />}

      {dash.decisionLog?.length > 0 && <details className="rounded-xl border border-white/10 bg-[#171717] p-4">
        <summary className="cursor-pointer text-sm font-bold text-white">Recent admin decisions ({dash.decisionLog.length})</summary>
        <p className="mt-2 text-xs text-zinc-400">Judge sheets are kept separately. Changes to advancement, places, vote totals, ranking and titles are recorded here.</p>
        <ol className="mt-3 space-y-2">{dash.decisionLog.map((entry, index) => <li key={`${entry.at}-${index}`} className="rounded-lg bg-[#222222] p-3 text-xs text-zinc-200"><strong className="text-white">{String(entry.action || 'Decision').replaceAll('_', ' ')}</strong> · {new Date(entry.at).toLocaleString('en-IN')}{entry.reason ? ` · ${entry.reason}` : ''}</li>)}</ol>
      </details>}

      {modal && <StartFormModal config={modal} busy={busy} onClose={() => setModal(null)} onConfirm={modal.onConfirm} />}
    </div>
  );
}
