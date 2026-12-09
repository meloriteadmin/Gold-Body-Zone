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
  { key: 1, label: '1. Category Rounds', sub: 'Elimination stages', icon: Vote },
  { key: 2, label: '2. Final Ranking', sub: 'Top performers compete', icon: ListOrdered },
  { key: 3, label: '3. Titles', sub: 'Pick directly or vote', icon: Award },
  { key: 4, label: '4. Final Results', sub: 'Print / announce', icon: Trophy },
];

const DIVISION_STATUS = {
  NOT_STARTED: { label: 'Not started', cls: 'border-white/15 bg-white/[0.04] text-zinc-400' },
  IN_PROGRESS: { label: 'On judges’ screens', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  RESULTS_READY: { label: 'Results ready', cls: 'border-blue-500/40 bg-blue-500/10 text-blue-300' },
  QUALIFIED: { label: 'Winner sent to Round 2', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
};

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

// ---------------------------------------------------------------------------
// Start-heat modal (Round 1 main / tie-break)
// ---------------------------------------------------------------------------
function StartFormModal({ config, onClose, onConfirm, busy }) {
  const { title, description, participants = [], allowPickParticipants = false, showLimit, defaultLimit = 20, groups = [], absentParticipants = [] } = config;
  const [limitMode, setLimitMode] = useState(defaultLimit ? 'custom' : 'none');
  const [limit, setLimit] = useState(defaultLimit ? String(defaultLimit) : '');
  const [groupId, setGroupId] = useState('');
  const [confirmAbsent, setConfirmAbsent] = useState(false);
  const [pickedIds, setPickedIds] = useState(() => participants.map((p) => p.id));
  const presets = [1, 3, 5, 10, 15, 20];

  useEffect(() => {
    setPickedIds(participants.map((p) => p.id));
  }, [participants]);

  const togglePicked = (id) => {
    setPickedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const confirm = () => {
    const payload = {};
    if (showLimit) payload.selectionLimit = limitMode === 'none' ? null : Number(limit) || null;
    if (groupId) payload.groupId = groupId;
    if (confirmAbsent) payload.confirmAbsent = true;
    if (allowPickParticipants && participants.length > 0) payload.participantIds = pickedIds;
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
                <button type="button" onClick={() => { setLimitMode('none'); setLimit(''); }} className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${limitMode === 'none' ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#222222] text-zinc-300'}`}>
                  No limit
                </button>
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
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
                  Trunk numbers on this form ({allowPickParticipants ? `${pickedIds.length}/${participants.length}` : participants.length})
                </p>
                {allowPickParticipants && (
                  <div className="flex gap-1.5 text-[10px] font-bold">
                    <button type="button" onClick={() => setPickedIds(participants.map((p) => p.id))} className="rounded bg-white/10 px-2 py-0.5 text-zinc-200 hover:text-white">All</button>
                    <button type="button" onClick={() => setPickedIds([])} className="rounded bg-white/5 px-2 py-0.5 text-zinc-400 hover:text-white">Clear</button>
                  </div>
                )}
              </div>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {participants.map((p) => {
                  const selected = !allowPickParticipants || pickedIds.includes(p.id);
                  if (!allowPickParticipants) return <TrunkBadge key={p.id} value={p.trunkNumber} size="sm" />;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => togglePicked(p.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-extrabold transition-colors ${
                        selected
                          ? 'border-[#F15A24] bg-[#F15A24]/20 text-white'
                          : 'border-white/10 bg-[#222222] text-zinc-500 opacity-60'
                      }`}
                    >
                      #{p.trunkNumber}
                    </button>
                  );
                })}
              </div>
              {allowPickParticipants && <p className="mt-1 text-[11px] text-zinc-400">Tap any trunk number to include or exclude them from this form.</p>}
            </div>
          )}
          <Banner tone="warn">The form appears immediately on every judge’s screen. Only one form can be open at a time.</Banner>
        </div>
        <div className="flex justify-end gap-2 border-t border-white/[0.08] p-4">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton onClick={confirm} disabled={busy || (absentParticipants.length > 0 && !confirmAbsent) || (allowPickParticipants && participants.length > 0 && pickedIds.length === 0) || (showLimit && limitMode === 'custom' && !(Number(limit) >= 1))}>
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
  if (!heat) return null;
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
        <PrimaryButton onClick={() => onClose(heat)} disabled={busy || heat.submittedCount === 0} className="px-5 py-3 text-sm">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
          Close &amp; Show Results {allIn ? '' : heat.submittedCount === 0 ? '(waiting for 1st sheet)' : `(${heat.totalJudges - heat.submittedCount} pending)`}
        </PrimaryButton>
        <GhostButton onClick={() => onCancel(heat)} disabled={busy} className="border-red-500/30 text-red-300">
          <X className="h-4 w-4" /> Cancel this form
        </GhostButton>
      </div>
      <p className="mt-2 text-[10px] text-zinc-400">Closing locks every judge’s screen until the next round and shows the result right below.</p>
    </div>
  );
}

function StickyHeatBar({ heat, judges, busy, onClose, onCancel }) {
  if (!heat) return null;
  const allIn = heat.submittedCount >= heat.totalJudges && heat.totalJudges > 0;
  return (
    <div className={`sticky bottom-3 z-40 rounded-2xl border p-3.5 shadow-2xl backdrop-blur-md ${allIn ? 'border-emerald-500/60 bg-[#0f1f17]/95' : 'border-amber-500/60 bg-[#1c160c]/95'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" />
            </span>
            <p className="truncate text-sm font-extrabold text-white">{heat.label}</p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${allIn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-200'}`}>
              {heat.submittedCount}/{heat.totalJudges} submitted
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {judges.map((j, i) => {
              const sub = heat.submissions.some((s) => s.judgeId === j.id);
              return (
                <span key={j.id} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${sub ? 'bg-emerald-500/20 text-emerald-200' : 'bg-white/10 text-zinc-300'}`}>
                  {sub ? '✓' : '⏳'} J{i + 1}
                </span>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GhostButton onClick={() => onCancel(heat)} disabled={busy} className="border-red-500/30 px-3 py-2 text-xs text-red-300">
            <X className="h-3.5 w-3.5" /> Cancel
          </GhostButton>
          <PrimaryButton onClick={() => onClose(heat)} disabled={busy || heat.submittedCount === 0} className="px-5 py-2.5 text-sm shadow-lg shadow-[#F15A24]/30">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
            Close &amp; Show Results {allIn ? '' : heat.submittedCount === 0 ? '(0 in)' : `(${heat.totalJudges - heat.submittedCount} left)`}
          </PrimaryButton>
        </div>
      </div>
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
    <summary className="cursor-pointer text-sm font-bold text-white">Change vote numbers (Admin)</summary>
    <p className="mt-1.5 text-xs text-zinc-400">Edit any participant&rsquo;s votes below and press Save. Judge sheets remain kept.</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {rows.map((row) => <label key={row.registrationId} className="flex items-center justify-between gap-3 rounded-lg bg-black/20 p-2 text-sm text-white">
        <span>#{row.participant?.trunkNumber} {row.participant?.participantName} <small className="block text-zinc-400">Judge votes: {row.judgeVotes ?? row.votes}</small></span>
        <input type="number" min="0" max="999" inputMode="numeric" value={totals[row.registrationId] ?? 0} onChange={(event) => setTotals((prev) => ({ ...prev, [row.registrationId]: event.target.value }))} className="h-11 w-20 rounded-lg border border-white/20 bg-[#141414] px-2 text-center text-white" aria-label={`Vote total for trunk ${row.participant?.trunkNumber}`} />
      </label>)}
    </div>
    <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional note (e.g. Recount)" className="mt-3 h-10 w-full rounded-lg border border-white/15 bg-[#141414] px-3 text-sm text-white" />
    <PrimaryButton className="mt-3" disabled={busy} onClick={() => onSave(heatId, totals, reason.trim() || 'Admin adjustment').then((ok) => { if (ok) setReason(''); })}>Save adjusted votes</PrimaryButton>
  </details>;
}

function AdminRankingControls({ heatId, rows, busy, onSave }) {
  const [order, setOrder] = useState(() => rows.map((row) => row.registrationId));
  const [reason, setReason] = useState('');
  useEffect(() => { setOrder(rows.map((row) => row.registrationId)); }, [heatId, rows.map((row) => row.registrationId).join(',')]);
  const byId = new Map(rows.map((row) => [row.registrationId, row]));
  const move = (index, step) => setOrder((prev) => { const next = [...prev]; [next[index], next[index + step]] = [next[index + step], next[index]]; return next; });
  return <details className="mt-4 rounded-xl border border-white/10 bg-[#222222] p-4">
    <summary className="cursor-pointer text-sm font-bold text-white">Change final ranking order (Admin)</summary>
    <p className="mt-1.5 text-xs text-zinc-400">Use ↑ and ↓ arrows to set the order you want, then press Save.</p>
    <div className="mt-3 space-y-2">{order.map((id, index) => { const row = byId.get(id); return <div key={id} className="flex items-center gap-3 rounded-lg bg-black/20 p-2 text-sm text-white">
      <strong className="w-7">{index + 1}.</strong><span className="flex-1">#{row?.participant?.trunkNumber} {row?.participant?.participantName} <small className="text-zinc-400">· Judge points {row?.total}</small></span>
      <button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="min-h-11 rounded-lg border border-white/20 px-3 disabled:opacity-40" aria-label={`Move ${row?.participant?.participantName} up`}>↑</button>
      <button type="button" disabled={index === order.length - 1} onClick={() => move(index, 1)} className="min-h-11 rounded-lg border border-white/20 px-3 disabled:opacity-40" aria-label={`Move ${row?.participant?.participantName} down`}>↓</button>
    </div>; })}</div>
    <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional note (e.g. Final review)" className="mt-3 h-10 w-full rounded-lg border border-white/15 bg-[#141414] px-3 text-sm text-white" />
    <PrimaryButton className="mt-3" disabled={busy} onClick={() => onSave(heatId, order, reason.trim() || 'Admin adjustment').then((ok) => { if (ok) setReason(''); })}>Save final ranking</PrimaryButton>
  </details>;
}

function Round1Division({ division, category, categoryParticipants = [], judges, openHeat, busy, stage, onStart, onTiebreak, onCompare, onQualify, onAdvance, onPlacements, onSaveVoteTotals, onNextStage }) {
  const stageData = division.stages?.[stage - 1];
  const results = stageData?.results;
  const [expanded, setExpanded] = useState(Boolean(stageData?.rootHeatId));
  const latestResultKey = `${stageData?.rootHeatId || ''}:${results?.tiebreakHeatIds?.length || 0}`;
  const seenResultKey = useRef(latestResultKey);
  useEffect(() => {
    // Auto-open the results whenever a stage has results or a form/tie-break closes.
    if (stageData?.rootHeatId) setExpanded(true);
    seenResultKey.current = latestResultKey;
  }, [latestResultKey, stageData?.rootHeatId, stage]);
  const suggested = stage === 3
    ? (division.qualifierIds.length ? division.qualifierIds : results?.suggestedQualifierIds || [])
    : (stageData?.decisionSaved ? stageData.advancementIds : results?.rows.slice(0, stageData?.target || 5).map((row) => row.registrationId) || []);
  const [picked, setPicked] = useState(() => new Set(suggested));
  const [comparisonPicked, setComparisonPicked] = useState([]);
  const [places, setPlaces] = useState(() => division.placementIds || []);
  const [placeCount, setPlaceCount] = useState(() => Math.max(division.placementIds?.length || 0, Math.min(3, categoryParticipants.length || 3)));
  const [directQualifierId, setDirectQualifierId] = useState(() => division.qualifierIds?.[0] || '');
  const placeGap = places.slice(0, placeCount).some((id, index) => Boolean(id) && index > 0 && !places[index - 1]);
  const duplicatePlace = places.slice(0, placeCount).filter(Boolean).length !== new Set(places.slice(0, placeCount).filter(Boolean)).size;

  useEffect(() => {
    setPicked(new Set(suggested));
    setComparisonPicked([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, stageData?.rootHeatId, division.qualifierIds.join(','), (stageData?.advancementIds || []).join(','), stageData?.decisionSaved, results?.tiebreakHeatIds?.length]);

  useEffect(() => {
    const savedPlaces = division.placementIds || [];
    setPlaces(savedPlaces);
    if (savedPlaces.length > 0) setPlaceCount(savedPlaces.length);
  }, [division.placementIds?.join(',')]);

  useEffect(() => {
    setDirectQualifierId(division.qualifierIds?.[0] || '');
  }, [division.qualifierIds?.join(',')]);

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
  const readyCount = stage === 1
    ? eligible
    : (priorStage?.advancementIds?.length || eligible);
  const startBlocked = rangeMissing || measurementMismatch > 0 || readyCount === 0;
  const prizePool = results?.rows?.length
    ? results.rows.map((row) => row.participant).filter(Boolean)
    : categoryParticipants;
  const maxPlaces = Math.max(1, prizePool.length);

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
  const tieGroups = results?.tieGroups || [];
  const qualifierChanged =
    pickedIds.length !== division.qualifierIds.length || pickedIds.some((id) => !division.qualifierIds.includes(id));
  const advancementChanged = !stageData?.decisionSaved || pickedIds.length !== (stageData?.advancementIds || []).length || pickedIds.some((id) => !stageData?.advancementIds?.includes(id));
  const activePlaces = places.slice(0, placeCount);
  const readyToSavePlaces = placeCount > 0 && activePlaces.filter(Boolean).length === placeCount && !placeGap && !duplicatePlace;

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
            {readyCount} {stage > 1 && priorStage?.advancementIds?.length ? `selected from Stage ${stage - 1}` : 'ready (confirmed, paid, trunk no.)'}
            {stage === 1 && missing > 0 && <span className="font-semibold text-amber-400"> · {missing} without trunk number</span>}
            {rangeMissing && <span className="font-semibold text-amber-400"> · Set this category’s trunk range in Check-in</span>}
            {measurementMismatch > 0 && <span className="font-semibold text-amber-400"> · {measurementMismatch} need category or measurement correction in Check-in</span>}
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
          <PrimaryButton disabled={busy || Boolean(openHeat) || judges.length === 0 || readyCount === 0 || startBlocked} onClick={() => onStart(division)} title={judges.length === 0 ? 'Create a judge first' : rangeMissing ? 'Set the category trunk range in Check-in first' : measurementMismatch > 0 ? 'Correct participant categories or measurements in Check-in first' : readyCount === 0 ? 'Assign at least one trunk number first' : ''}>
            <Play className="h-3.5 w-3.5" /> {results ? `Run Stage ${stage} again` : `Start Stage ${stage}`}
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
            {stageData?.decisionSaved && !advancementChanged && onNextStage && (
              <PrimaryButton onClick={onNextStage} className="bg-emerald-600 from-emerald-600 to-emerald-500">
                Go to Stage {stage + 1} →
              </PrimaryButton>
            )}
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-white">Category prizes</p>
                <p className="mt-0.5 text-xs text-zinc-300">Choose how many places to award in {division.categoryName}, then pick each winner.</p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <span>How many places?</span>
                <input
                  type="number"
                  min="0"
                  max={maxPlaces}
                  value={placeCount}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(maxPlaces, Number(e.target.value) || 0));
                    setPlaceCount(n);
                    setPlaces((prev) => prev.slice(0, n));
                  }}
                  className="h-9 w-20 rounded-lg border border-white/20 bg-[#222222] px-2 text-center text-sm font-bold text-white"
                />
              </label>
            </div>
            {placeCount > 0 && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {Array.from({ length: placeCount }, (_, index) => (
                  <label key={index} className="text-sm text-zinc-200">{ordinal(index + 1)} place
                    <select value={places[index] || ''} onChange={(event) => setPlaces((prev) => { const next = [...prev]; next[index] = event.target.value; if (!event.target.value) next.splice(index + 1); return next; })} disabled={index > 0 && !places[index - 1]} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-white disabled:opacity-50">
                      <option value="">Choose participant</option>
                      {prizePool.filter((person) => person.id === places[index] || !activePlaces.includes(person.id)).map((person) => <option key={person.id} value={person.id}>#{person.trunkNumber} {person.participantName}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <PrimaryButton disabled={busy || Boolean(openHeat) || !readyToSavePlaces} onClick={() => onPlacements(division, activePlaces.filter(Boolean))}>Save category places</PrimaryButton>
              {division.placementIds?.length > 0 && <GhostButton disabled={busy || Boolean(openHeat)} onClick={() => { if (window.confirm(`Clear category places for ${division.categoryName}?`)) onPlacements(division, []); }}>Clear places</GhostButton>}
            </div>
          </div>}
        </div>
      )}

      {(!results || stage < 3) && categoryParticipants.length > 0 && (
        <details className="border-t border-white/[0.06] p-4">
          <summary className="cursor-pointer text-xs font-bold text-zinc-300 hover:text-white">
            Admin direct control: skip stages &amp; choose Top Performer or Category Prizes directly
          </summary>
          <div className="mt-3 space-y-4">
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/5 p-3">
              <label className="min-w-48 flex-1 text-xs font-bold text-white">
                Top Performer for Round 2
                <select value={directQualifierId} onChange={(e) => setDirectQualifierId(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-sm text-white">
                  <option value="">— No top performer —</option>
                  {categoryParticipants.map((p) => (
                    <option key={p.id} value={p.id}>#{p.trunkNumber} {p.participantName}</option>
                  ))}
                </select>
              </label>
              <PrimaryButton disabled={busy || Boolean(openHeat)} onClick={() => onQualify(division, directQualifierId ? [directQualifierId] : [])}>
                <CheckCircle2 className="h-3.5 w-3.5" /> {directQualifierId ? 'Save Top Performer' : 'Clear Top Performer'}
              </PrimaryButton>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-white">Category prizes (any number of places)</p>
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  Places:
                  <input
                    type="number"
                    min="0"
                    max={maxPlaces}
                    value={placeCount}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(maxPlaces, Number(e.target.value) || 0));
                      setPlaceCount(n);
                      setPlaces((prev) => prev.slice(0, n));
                    }}
                    className="h-8 w-16 rounded-lg border border-white/20 bg-[#222222] px-2 text-center text-xs font-bold text-white"
                  />
                </label>
              </div>
              {placeCount > 0 && (
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {Array.from({ length: placeCount }, (_, index) => (
                    <label key={index} className="text-xs text-zinc-200">{ordinal(index + 1)} place
                      <select value={places[index] || ''} onChange={(event) => setPlaces((prev) => { const next = [...prev]; next[index] = event.target.value; if (!event.target.value) next.splice(index + 1); return next; })} disabled={index > 0 && !places[index - 1]} className="mt-1 h-10 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-white disabled:opacity-50">
                        <option value="">Choose participant</option>
                        {categoryParticipants.filter((person) => person.id === places[index] || !activePlaces.includes(person.id)).map((person) => <option key={person.id} value={person.id}>#{person.trunkNumber} {person.participantName}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <PrimaryButton disabled={busy || Boolean(openHeat) || !readyToSavePlaces} onClick={() => onPlacements(division, activePlaces.filter(Boolean))}>Save places</PrimaryButton>
                {division.placementIds?.length > 0 && <GhostButton disabled={busy || Boolean(openHeat)} onClick={() => onPlacements(division, [])}>Clear places</GhostButton>}
              </div>
            </div>
          </div>
        </details>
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
  const pendingCategories = dash.round1.divisions.filter((division) => !division.groupId && (dash.categories.find((category) => category.id === division.categoryId)?.eligibleCount || 0) > 0 && !division.qualifierIds.length);
  const allTrunked = useMemo(() => (dash.eligibleParticipants || []).filter((p) => p.trunkNumber != null), [dash.eligibleParticipants]);
  const [selectedIds, setSelectedIds] = useState(() => (round2.finalists.length ? round2.finalists.map((p) => p.id) : allTrunked.map((p) => p.id)));
  const [editParticipants, setEditParticipants] = useState(false);
  const [comparisonSelected, setComparisonSelected] = useState([]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (round2.finalists.length > 0) return round2.finalists.map((p) => p.id);
      if (prev.length > 0) return prev;
      return allTrunked.map((p) => p.id);
    });
  }, [round2.finalists, allTrunked]);

  const toggleComparison = (id) => setComparisonSelected((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  const toggleRound2Member = (id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  const activePool = allTrunked.filter((p) => selectedIds.includes(p.id));
  return (
    <div className="space-y-4">
      <SectionCard
        title="Finalists (Round 2 Ranking)"
        subtitle="Top performers from each category compete here (or pick any participants directly if you skipped Round 1). Judges give unique points; highest total ranks first."
        icon={Crown}
        actions={
          <div className="flex flex-wrap gap-2">
            <GhostButton onClick={() => setEditParticipants((v) => !v)}>
              {editParticipants ? 'Done picking' : `Edit participants (${activePool.length})`}
            </GhostButton>
            <PrimaryButton disabled={busy || Boolean(openHeat) || judges.length === 0 || activePool.length === 0} onClick={() => onStart(selectedIds)}>
              <Play className="h-3.5 w-3.5" /> {results ? 'Run Form 2 again' : 'Start Form 2 (Ranking)'}
            </PrimaryButton>
          </div>
        }
      >
        {pendingCategories.length > 0 && (
          <Banner tone="info">
            Categories without a Round 1 Top Performer yet: {pendingCategories.map((division) => division.categoryName).join(', ')}. You can still run Round 2 right now with the selected participants below.
          </Banner>
        )}
        {editParticipants && (
          <div className="mb-3 rounded-xl border border-white/10 bg-[#141414] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-white">Choose who competes in Round 2 ({selectedIds.length}/{allTrunked.length})</span>
              <div className="flex flex-wrap gap-1.5">
                {round2.finalists.length > 0 && (
                  <button type="button" onClick={() => setSelectedIds(round2.finalists.map((p) => p.id))} className="rounded bg-[#F15A24]/20 px-2 py-1 text-[11px] font-bold text-[#F15A24]">Round 1 Top Performers ({round2.finalists.length})</button>
                )}
                <button type="button" onClick={() => setSelectedIds(allTrunked.map((p) => p.id))} className="rounded bg-white/10 px-2 py-1 text-[11px] font-bold text-zinc-200">All ({allTrunked.length})</button>
                <button type="button" onClick={() => setSelectedIds([])} className="rounded bg-white/5 px-2 py-1 text-[11px] text-zinc-400">Clear</button>
              </div>
            </div>
            <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
              {allTrunked.map((p) => {
                const on = selectedIds.includes(p.id);
                return (
                  <button type="button" key={p.id} onClick={() => toggleRound2Member(p.id)} className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${on ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#1d1d1d] text-zinc-400'}`}>
                    #{p.trunkNumber} {p.participantName}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {activePool.length === 0 ? (
          <Banner tone="warn">No participants selected yet. Choose Top Performers in Round 1, or click &ldquo;Edit participants&rdquo; above to pick anyone directly.</Banner>
        ) : (
          <div className="flex flex-wrap gap-2">
            {activePool.map((p) => (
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
  const [mode, setMode] = useState('DIRECT'); // 'DIRECT' | 'VOTE'
  const [directWinnerId, setDirectWinnerId] = useState('');
  const [winnerChoices, setWinnerChoices] = useState({});
  const [allowRepeatTitle, setAllowRepeatTitle] = useState({});

  const awardedTitles = useMemo(
    () => new Set(titleAwards.map((award) => award.title.toLowerCase())),
    [titleAwards]
  );
  const activeTitle = formTitle.trim();
  const pendingResults = round3.titleResults.filter((result) => !awardedTitles.has(result.title.toLowerCase()));
  const winnerIds = useMemo(() => new Set(titleAwards.filter((award) => award.excludeFromFutureTitles).map((award) => award.registrationId)), [titleAwards]);

  const rankedPool = useMemo(() => {
    if (round2.results?.rows?.length) {
      return round2.results.rows.map((row) => ({ ...row.participant, rankPos: row.position, rankPts: row.total })).filter((p) => p.id);
    }
    if (round2.finalists?.length) return round2.finalists;
    return (dash.eligibleParticipants || []).filter((p) => p.trunkNumber != null);
  }, [round2, dash.eligibleParticipants]);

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

  const saveSingleAward = async (title, registrationId, excludeFromFuture = false) => {
    const cleanTitle = String(title || '').trim().replace(/\s+/g, ' ');
    if (!cleanTitle || !registrationId) return;
    const awards = [
      ...titleAwards
        .filter((award) => award.title.toLowerCase() !== cleanTitle.toLowerCase())
        .map((award) => ({ title: award.title, registrationId: award.registrationId, excludeFromFutureTitles: award.excludeFromFutureTitles })),
      { title: cleanTitle, registrationId, excludeFromFutureTitles: excludeFromFuture },
    ];
    if (await onSaveAwards(awards)) {
      setFormTitle('');
      setDirectWinnerId('');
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

  const judgeIndexById = useMemo(() => new Map(judges.map((j, i) => [j.id, `J${i + 1}`])), [judges]);
  const quickTitles = ['Overall Champion', 'First Runner-Up', 'Second Runner-Up', 'Third Runner-Up', 'Best Poser', 'Most Muscular'];

  return (
    <div className="space-y-4">
      {pendingResults.length > 0 && (
        <SectionCard
          title="Judge Vote Result — Confirm Winner"
          subtitle="Review the votes below. You can change the vote counts or pick any winner yourself before saving."
          icon={Crown}
          className="border-amber-500/40 bg-amber-500/[0.04]"
        >
          <div className="space-y-3">
            {pendingResults.map((t) => (
              <div key={t.title} className="rounded-xl border border-white/10 bg-[#181818] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold tracking-wider text-[#F15A24] uppercase">Title voted</p>
                    <h4 className="font-display text-xl font-extrabold text-white uppercase">{t.title}</h4>
                  </div>
                  {t.winnerId && <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-300">Leading: #{t.winnerParticipant?.trunkNumber}</span>}
                  {t.isTied && <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-bold text-amber-300">Tie</span>}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.votes.map((v) => (
                    <div key={v.registrationId} className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${v.registrationId === t.winnerId ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100' : 'border-white/10 bg-white/[0.03] text-zinc-300'}`}>
                      <TrunkBadge value={v.participant?.trunkNumber} size="sm" />
                      <div>
                        <p className="font-bold text-white">{v.participant?.participantName || 'Participant'}</p>
                        <p className="text-[10px] text-zinc-400">
                          <strong className="text-[#F15A24]">{v.votes}</strong> vote{v.votes === 1 ? '' : 's'}
                          {v.votedByJudgeIds?.length > 0 && ` (${v.votedByJudgeIds.map((jid) => judgeIndexById.get(jid) || 'J').join(', ')})`}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
                <AdminVoteControls heatId={t.rootHeatId} rows={t.votes} busy={busy || Boolean(openHeat)} onSave={onSaveVoteTotals} />
                {t.isTied && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                    <span className="text-amber-100">Equal votes. You can re-vote the tied trunks or directly choose the winner below.</span>
                    <GhostButton disabled={busy || Boolean(openHeat)} onClick={() => onTitleTiebreak(t)} className="border-amber-500/40 text-amber-200">
                      <Swords className="h-3.5 w-3.5" /> Re-vote tied trunks
                    </GhostButton>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <label className="min-w-44 flex-1 text-sm font-semibold text-white">Final Winner (Admin Choice)
                    <select value={winnerChoices[t.title] ?? t.winnerId ?? ''} onChange={(event) => setWinnerChoices((prev) => ({ ...prev, [t.title]: event.target.value }))} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#222222] px-2 text-white">
                      <option value="">Choose winner…</option>
                      {t.votes.map((vote) => <option key={vote.registrationId} value={vote.registrationId}>#{vote.participant?.trunkNumber} {vote.participant?.participantName} · {vote.votes} votes</option>)}
                    </select>
                  </label>
                  <PrimaryButton disabled={busy || Boolean(openHeat) || !(winnerChoices[t.title] ?? t.winnerId)} onClick={() => saveSingleAward(t.title, winnerChoices[t.title] ?? t.winnerId, !allowRepeatTitle[t.title])}>
                    <CheckCircle2 className="h-4 w-4" /> Confirm &amp; Save Winner
                  </PrimaryButton>
                </div>
                <label className="mt-2 flex min-h-10 items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={Boolean(allowRepeatTitle[t.title])} onChange={(event) => setAllowRepeatTitle((prev) => ({ ...prev, [t.title]: event.target.checked }))} className="h-4 w-4 accent-[#F15A24]" />
                  Allow this winner to compete for another title
                </label>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Give a Title"
        subtitle="Pick a title, then either choose the winner yourself or send it to the judges for a vote."
        icon={Award}
      >
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-bold text-white">1. Choose or type a title</p>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {quickTitles.map((qt) => (
                <button
                  key={qt}
                  type="button"
                  onClick={() => setFormTitle(qt)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                    formTitle.toLowerCase() === qt.toLowerCase()
                      ? 'border-[#F15A24] bg-[#F15A24] text-white'
                      : 'border-white/10 bg-[#222222] text-zinc-300 hover:border-[#F15A24]/50'
                  }`}
                >
                  {qt}{awardedTitles.has(qt.toLowerCase()) ? ' ✓' : ''}
                </button>
              ))}
            </div>
            <TitleCombobox options={standardTitles} exclude={[]} value={formTitle} placeholder="Or search / type any custom title…" onChange={setFormTitle} />
          </div>

          <div>
            <p className="mb-2 text-xs font-bold text-white">2. How do you want to choose the winner?</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('DIRECT')}
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  mode === 'DIRECT' ? 'border-[#F15A24] bg-[#F15A24]/15 text-white' : 'border-white/10 bg-[#1a1a1a] text-zinc-300 hover:border-white/25'
                }`}
              >
                <Crown className={`h-5 w-5 shrink-0 ${mode === 'DIRECT' ? 'text-[#F15A24]' : 'text-zinc-500'}`} />
                <div>
                  <span className="block text-sm font-bold">Pick Winner Directly</span>
                  <span className="block text-[11px] text-zinc-400">Admin selects the winner immediately (no judge vote)</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('VOTE')}
                className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  mode === 'VOTE' ? 'border-[#F15A24] bg-[#F15A24]/15 text-white' : 'border-white/10 bg-[#1a1a1a] text-zinc-300 hover:border-white/25'
                }`}
              >
                <Vote className={`h-5 w-5 shrink-0 ${mode === 'VOTE' ? 'text-[#F15A24]' : 'text-zinc-500'}`} />
                <div>
                  <span className="block text-sm font-bold">Ask Judges to Vote</span>
                  <span className="block text-[11px] text-zinc-400">Send Form 3 to judges, then confirm or adjust</span>
                </div>
              </button>
            </div>
          </div>

          {mode === 'DIRECT' ? (
            <div className="rounded-xl border border-white/10 bg-[#141414] p-4">
              <label className="block text-xs font-bold text-white">
                3. Select the Winner {round2.results ? '(sorted by Round 2 rank)' : ''}
                <select
                  value={directWinnerId}
                  onChange={(e) => setDirectWinnerId(e.target.value)}
                  className="mt-2 h-12 w-full rounded-xl border border-white/20 bg-[#222222] px-3 text-sm text-white"
                >
                  <option value="">— Choose participant —</option>
                  {rankedPool.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.rankPos ? `Rank #${p.rankPos} · ` : ''}Trunk #{p.trunkNumber} · {p.participantName} ({p.categoryName})
                    </option>
                  ))}
                </select>
              </label>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  {activeTitle && directWinnerId
                    ? <>Saving <strong className="text-white">{activeTitle}</strong></>
                    : 'Choose a title and participant above.'}
                </span>
                <PrimaryButton
                  disabled={busy || Boolean(openHeat) || !activeTitle || !directWinnerId}
                  onClick={() => saveSingleAward(activeTitle, directWinnerId, false)}
                >
                  <CheckCircle2 className="h-4 w-4" /> Save Title Winner
                </PrimaryButton>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#141414] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-white">3. Choose competing trunks ({selectedIds.length}/{remaining.length})</p>
                {remaining.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {remaining.length > 5 && (
                      <button type="button" onClick={() => setSelectedIds(remaining.slice(0, 5).map((p) => p.id))} className="rounded-lg border border-[#F15A24]/40 bg-[#F15A24]/15 px-2.5 py-1 font-bold text-[#F15A24]">Top 5</button>
                    )}
                    <button type="button" onClick={() => setSelectedIds(remaining.map((p) => p.id))} className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 font-semibold text-zinc-200">All ({remaining.length})</button>
                    <button type="button" onClick={() => setSelectedIds([])} className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-semibold text-zinc-400">Clear</button>
                  </div>
                )}
              </div>
              {remaining.length === 0 ? (
                <p className="mt-3 text-zinc-400">No eligible participants available.</p>
              ) : (
                <div className="mt-3 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                  {remaining.map((person) => {
                    const checked = selectedIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleParticipant(person.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                          checked ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#1d1d1d] text-zinc-400'
                        }`}
                      >
                        {person.rankPos && <span className="text-[10px] text-zinc-400">#{person.rankPos}</span>}
                        <span>Trunk #{person.trunkNumber}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                <span className="text-zinc-400">
                  {!activeTitle ? 'Choose a title in step 1.' : selectedIds.length === 0 ? 'Pick at least one trunk.' : <>Ready to send <strong className="text-white">{activeTitle}</strong> to {judges.length} judge(s).</>}
                </span>
                <PrimaryButton disabled={busy || Boolean(openHeat) || judges.length === 0 || selectedIds.length === 0 || !activeTitle} onClick={startVote}>
                  <Play className="h-3.5 w-3.5" /> Send Vote to Judges
                </PrimaryButton>
              </div>
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard title={`Awarded Titles (${titleAwards.length})`} subtitle="All saved titles appear in Final Results. Gifts are decided manually by admin." icon={Trophy}>
        {titleAwards.length === 0 ? (
          <p className="text-xs text-zinc-500">No titles awarded yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {titleAwards.map((award) => (
              <div key={award.title} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-300 uppercase">{award.title}</p>
                  <p className="mt-0.5 truncate text-sm font-bold text-white">#{award.participant?.trunkNumber} · {award.participant?.participantName}</p>
                </div>
                <GhostButton disabled={busy || Boolean(openHeat)} onClick={() => removeAward(award.title)} className="px-2.5 py-1.5 text-[11px]">
                  <Trash2 className="h-3 w-3" /> Remove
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
                    {d.placements?.map((person, index) => <p key={person.id} className="text-sm text-white"><strong>{ordinal(index + 1)} place:</strong> {participantLabel(person)}</p>)}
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
  const [showJudges, setShowJudges] = useState(false);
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
    const previousIds = round1Stage > 1 ? division.stages?.[round1Stage - 2]?.advancementIds || [] : [];
    const fallbackIds = round1Stage === 3 && previousIds.length === 0 ? (division.stages?.[0]?.advancementIds || []) : previousIds;
    const categoryParticipants = (dash.eligibleParticipants || []).filter((person) => person.categoryId === division.categoryId && person.trunkNumber != null);
    const modalParticipants = fallbackIds.length > 0
      ? fallbackIds.map((id) => categoryParticipants.find((person) => person.id === id)).filter(Boolean)
      : categoryParticipants;
    const anyHeatStarted = dash.heats.some((heat) => heat.status !== 'CANCELLED');
    const absentForStart = anyHeatStarted
      ? (dash.absentParticipants || []).filter((person) => person.categoryId === division.categoryId)
      : (dash.absentParticipants || []);
    setModal({
      title: `Form 1 · Stage ${round1Stage} · ${division.categoryName}${division.groupName ? ` (${division.groupName})` : ''}`,
      description: 'Judges mark X on the trunk numbers they select. Votes are counted per participant.',
      showLimit: true,
      allowPickParticipants: true,
      defaultLimit: round1Stage === 1 ? 20 : round1Stage === 2 ? 5 : 1,
      participants: modalParticipants,
      groups: [],
      absentParticipants: absentForStart,
      onConfirm: (opts) =>
        run(
          () => apiClient.openLiveHeat(competition.id, { round: 1, stage: round1Stage, categoryId: division.categoryId, groupId: division.groupId || undefined, selectionLimit: opts.selectionLimit, participantIds: opts.participantIds, confirmAbsent: opts.confirmAbsent }),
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
      showLimit: round === 1,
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
      showLimit: round === 1,
      defaultLimit: 1,
      onConfirm: (opts) => run(() => apiClient.openLiveHeat(competition.id, { round, parentHeatId: rootHeatId, participantIds: ids, comparison: true, selectionLimit: round === 1 ? (opts.selectionLimit || 1) : undefined }), 'Comparison sent to judges.').then((ok) => ok && setModal(null)),
    });
  };

  const closeHeat = (heat) => {
    if (heat.submittedCount < heat.totalJudges) {
      if (!window.confirm(`Only ${heat.submittedCount} of ${heat.totalJudges} judges submitted. Close the form and show results with the submitted sheets anyway?`)) return;
    }
    run(() => apiClient.closeLiveHeat(heat.id), 'Form closed. Judges’ screens are locked until the next round. Results are shown below.').then(() => {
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

  const startRound2 = (participantIds = []) => {
    if (!participantIds.length) return;
    if (!window.confirm(`Start Form 2 (Ranking) with ${participantIds.length} participant(s)?`)) return;
    run(() => apiClient.openLiveHeat(competition.id, { round: 2, participantIds }), 'Form 2 (ranking) is now on the judges’ screens.');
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

      {judges.length === 0 ? (
        <LiveJudgesPanel competition={competition} judges={judges} competitions={competitions} onChanged={() => load({ silent: true })} onMessage={notify} />
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#171717]">
          <button
            type="button"
            onClick={() => setShowJudges((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.02]"
          >
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-7 items-center rounded-lg bg-emerald-500/15 px-2 text-xs font-bold text-emerald-300">
                {judges.length} Judge{judges.length === 1 ? '' : 's'} ready
              </span>
              <span className="text-xs text-zinc-400">
                {judges.map((j, i) => `J${i + 1}: ${j.name}`).join(' · ')}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#F15A24]">
              {showJudges ? <><ChevronUp className="h-4 w-4" /> Hide links</> : <><ChevronDown className="h-4 w-4" /> Show judge links</>}
            </span>
          </button>
          {showJudges && (
            <div className="border-t border-white/[0.06] p-3">
              <LiveJudgesPanel competition={competition} judges={judges} competitions={competitions} onChanged={() => load({ silent: true })} onMessage={notify} />
            </div>
          )}
        </div>
      )}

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
              {[1, 2, 3].map((stage) => {
                const activeDiv = dash.round1.divisions.find((division) => division.divisionKey === (selectedDivisionKey || dash.round1.divisions[0]?.divisionKey));
                const sData = activeDiv?.stages?.[stage - 1];
                const isDone = stage < 3 ? Boolean(sData?.decisionSaved) : Boolean(activeDiv?.qualifierIds?.length && activeDiv?.placementIds?.length);
                const hasResults = Boolean(sData?.rootHeatId);
                return (
                  <button key={stage} type="button" role="tab" aria-selected={round1Stage === stage} onClick={() => setRound1Stage(stage)} className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-bold ${round1Stage === stage ? 'border-[#F15A24] bg-[#F15A24]/15 text-white' : 'border-white/10 text-zinc-300'}`}>
                    <span>Stage {stage}</span>
                    {isDone ? <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">Done</span> : hasResults ? <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] text-blue-300">Results</span> : null}
                  </button>
                );
              })}
            </div>
            {dash.round1.divisions.length === 0 && <p className="text-xs text-zinc-500">This competition has no categories.</p>}
            {dash.round1.divisions.filter((division) => division.divisionKey === (selectedDivisionKey || dash.round1.divisions[0]?.divisionKey)).map((d) => (
              <Round1Division
                key={d.divisionKey}
                division={d}
                category={categoriesById.get(d.categoryId)}
                categoryParticipants={(dash.eligibleParticipants || []).filter((p) => p.categoryId === d.categoryId && p.trunkNumber != null)}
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
                onNextStage={round1Stage < 3 ? () => setRound1Stage((s) => Math.min(3, s + 1)) : undefined}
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

      <StickyHeatBar heat={openHeat} judges={judges} busy={busy} onClose={closeHeat} onCancel={cancelHeat} />

      {modal && <StartFormModal config={modal} busy={busy} onClose={() => setModal(null)} onConfirm={modal.onConfirm} />}
    </div>
  );
}
