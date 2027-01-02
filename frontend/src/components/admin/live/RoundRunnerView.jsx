import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Eye,
  ListOrdered,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Unlock,
  Vote,
  X,
} from 'lucide-react';
import { CategoryRoundButtons } from './CategoryRoundModals.jsx';
import { ResetScoringDialog } from './JudgingOverview.jsx';
import {
  Banner,
  GhostButton,
  IosNavBar,
  IosSegmentedControl,
  PrimaryButton,
  SectionCard,
  TrunkBadge,
} from './liveUi.jsx';

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

// ---------------------------------------------------------------------------
// Admin Override Controls (Vote counts & Ranking order)
// ---------------------------------------------------------------------------
function AdminVoteControls({ heatId, rows, busy, onSave, overrideTitle = null }) {
  const [totals, setTotals] = useState(() => Object.fromEntries(rows.map((r) => [r.registrationId, String(r.votes ?? 0)])));
  const [reason, setReason] = useState('');
  useEffect(() => {
    setTotals(Object.fromEntries(rows.map((r) => [r.registrationId, String(r.votes ?? 0)])));
    // Reset only when switching to a different heat, never during live polling updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heatId]);

  return (
    <details className="mt-3 rounded-xl border border-white/10 bg-[#141416] p-3.5">
      <summary className="cursor-pointer text-xs font-bold text-zinc-200 hover:text-white">
        Admin: Change vote numbers
      </summary>
      <p className="mt-1 text-[11px] text-zinc-400">Edit any participant&rsquo;s votes and press Save. Judge sheets stay intact.</p>
      <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <label key={row.registrationId} className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.04] p-2.5 text-xs text-white">
            <span className="min-w-0 truncate">
              <strong>#{row.participant?.trunkNumber}</strong> {row.participant?.participantName}
              <small className="block text-zinc-400">Judge votes: {row.judgeVotes ?? row.votes}</small>
            </span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={totals[row.registrationId] ?? ''}
              onChange={(e) => setTotals((prev) => ({ ...prev, [row.registrationId]: e.target.value.replace(/\D/g, '') }))}
              onFocus={(e) => e.target.select()}
              className="h-10 w-20 rounded-lg border border-white/20 bg-[#1c1c1e] px-2 text-center text-sm font-bold text-white tabular-nums"
            />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional note (e.g. Recount)"
          className="h-10 min-w-44 flex-1 rounded-lg border border-white/15 bg-[#1c1c1e] px-3 text-xs text-white"
        />
        <PrimaryButton
          disabled={busy}
          onClick={() => onSave(heatId, totals, reason.trim() || 'Admin adjustment', overrideTitle).then((ok) => ok && setReason(''))}
        >
          Save adjusted votes
        </PrimaryButton>
      </div>
    </details>
  );
}

function AdminRankingControls({ heatId, rows, busy, onSave }) {
  const [order, setOrder] = useState(() => rows.map((r) => r.registrationId));
  const [reason, setReason] = useState('');
  useEffect(() => {
    setOrder(rows.map((r) => r.registrationId));
    // Reset only when switching to a different heat, never during live polling updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heatId]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.registrationId, r])), [rows]);
  const move = (idx, step) => {
    setOrder((prev) => {
      const next = [...prev];
      [next[idx], next[idx + step]] = [next[idx + step], next[idx]];
      return next;
    });
  };

  return (
    <details className="mt-3 rounded-xl border border-white/10 bg-[#141416] p-3.5">
      <summary className="cursor-pointer text-xs font-bold text-zinc-200 hover:text-white">
        Admin: Change ranking order (↑ / ↓)
      </summary>
      <p className="mt-1 text-[11px] text-zinc-400">Move anyone up or down to set the final ranking order.</p>
      <div className="mt-2.5 space-y-1.5">
        {order.map((id, idx) => {
          const row = byId.get(id);
          return (
            <div key={id} className="flex items-center gap-3 rounded-lg bg-white/[0.04] p-2 text-xs text-white">
              <strong className="w-6 text-center text-[#F15A24]">{idx + 1}.</strong>
              <span className="min-w-0 flex-1 truncate">
                #{row?.participant?.trunkNumber} {row?.participant?.participantName}{' '}
                <small className="text-zinc-400">· Judge pts {row?.total ?? 0}</small>
              </span>
              <button type="button" disabled={idx === 0} onClick={() => move(idx, -1)} className="h-9 w-9 rounded-lg border border-white/15 font-bold disabled:opacity-30">↑</button>
              <button type="button" disabled={idx === order.length - 1} onClick={() => move(idx, 1)} className="h-9 w-9 rounded-lg border border-white/15 font-bold disabled:opacity-30">↓</button>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional note (e.g. Admin review)"
          className="h-10 min-w-44 flex-1 rounded-lg border border-white/15 bg-[#1c1c1e] px-3 text-xs text-white"
        />
        <PrimaryButton
          disabled={busy}
          onClick={() => onSave(heatId, order, reason.trim() || 'Admin adjustment').then((ok) => ok && setReason(''))}
        >
          Save ranking order
        </PrimaryButton>
      </div>
    </details>
  );
}

function JudgeSubmissionTable({ results, submissions, judges, label }) {
  const participantById = new Map(results.flatMap((result) => result.votes.map((vote) => [vote.registrationId, vote.participant])));
  const submittedByJudge = new Map(submissions.map((submission) => [submission.judgeId, submission]));
  const judgeRows = [
    ...judges,
    ...submissions.filter((submission) => !judges.some((judge) => judge.id === submission.judgeId))
      .map((submission) => ({ id: submission.judgeId, name: submission.judgeName || 'Judge' })),
  ];

  return (
    <div className="rounded-2xl border border-white/10 bg-[#141416] p-3.5">
      <p className="mb-2 text-xs font-bold text-white">{label}</p>
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[36rem] text-left text-xs">
          <thead className="bg-white/[0.04] text-[10px] font-bold text-zinc-400 uppercase">
            <tr>
              <th scope="col" className="w-44 px-3 py-2">Judge</th>
              <th scope="col" className="w-48 px-3 py-2">Title</th>
              <th scope="col" className="px-3 py-2">Selected participant</th>
            </tr>
          </thead>
          {judgeRows.map((judge, index) => {
            const submission = submittedByJudge.get(judge.id);
            return (
              <tbody key={judge.id} className="border-t border-white/10">
                {results.map((result, titleIndex) => {
                  const selectedId = submission?.payload?.titles?.[result.title];
                  const participant = participantById.get(selectedId);
                  return (
                    <tr key={result.title} className="border-b border-white/[0.04] last:border-b-0">
                      {titleIndex === 0 && (
                        <th scope="rowgroup" rowSpan={results.length} className="bg-white/[0.02] px-3 py-2 align-top font-bold text-white">
                          J{index + 1} · {judge.name}
                          <span className={`mt-1 block text-[10px] ${submission ? 'text-emerald-300' : 'text-zinc-500'}`}>
                            {submission ? 'Submitted' : 'No submission'}
                          </span>
                        </th>
                      )}
                      <th scope="row" className="px-3 py-2 font-semibold text-zinc-300">{result.title}</th>
                      <td className="px-3 py-2 text-zinc-200">
                        {participant ? <><span className="font-bold text-[#F15A24]">#{participant.trunkNumber}</span> {participant.participantName}</> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>
    </div>
  );
}

function TitleVoteTable({ rows, label }) {
  const hasAdjustedVotes = rows.some((row) => row.votes !== (row.judgeVotes ?? row.votes));

  return (
    <div className="mt-3">
      <p className="mb-2 text-[11px] font-bold text-zinc-300">{label}</p>
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-max text-left text-xs">
          <thead className="bg-white/[0.04] text-[10px] font-bold text-zinc-400">
            <tr>
              <th scope="col" className="px-3 py-2">Trunk</th>
              <th scope="col" className="px-3 py-2">Participant</th>
              <th scope="col" className="px-3 py-2 text-center">Judge votes</th>
              {hasAdjustedVotes && <th scope="col" className="px-3 py-2 text-center">Final votes</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {rows.map((row) => (
              <tr key={row.registrationId} className="text-zinc-200">
                <td className="px-3 py-2"><TrunkBadge value={row.participant?.trunkNumber} size="sm" /></td>
                <td className="px-3 py-2 font-bold text-white">{row.participant?.participantName}</td>
                <td className="px-3 py-2 text-center font-display text-base font-extrabold text-[#F15A24]">{row.judgeVotes ?? row.votes}</td>
                {hasAdjustedVotes && <td className="px-3 py-2 text-center font-bold text-white">{row.votes}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Start Round Modal (3 options: Elimination, Ranking, Title)
// ---------------------------------------------------------------------------
function StartRoundSheet({
  roundNumber,
  scope,
  scopeTitle,
  initialChoice = '',
  poolParticipants,
  defaultParticipantIds,
  latestRankingRows,
  judgeVoteTopParticipants = [],
  judgeVotePoolLabel = '',
  savedPlacementIds = [],
  savedQualifierIds = [],
  scopedAwards = [],
  standardTitles,
  judgesCount,
  busy,
  actionError = '',
  onClose,
  onStartHeat,
  onSaveScopeTitleAwards,
  onSaveCategoryPrizesAndQualifiers,
}) {
  const [choice, setChoice] = useState(initialChoice); // '' | 'ELIMINATION' | 'RANKING' | 'TITLE' | 'CATEGORY_PRIZES'
  const [prizeMode, setPrizeMode] = useState('FROM_RANKING'); // 'FROM_RANKING' | 'ADMIN_DIRECT' | 'JUDGES_VOTE'
  const [pickedIds, setPickedIds] = useState(() => (
    defaultParticipantIds?.length ? defaultParticipantIds : poolParticipants.map((p) => p.id)
  ));
  const [judgeVoteIds, setJudgeVoteIds] = useState(() => (
    judgeVoteTopParticipants.length ? judgeVoteTopParticipants.map((p) => p.id) : poolParticipants.map((p) => p.id)
  ));
  const [limitMode, setLimitMode] = useState('none');
  const [limit, setLimit] = useState('5');
  const [localError, setLocalError] = useState('');

  const baseStandards = useMemo(
    () => (standardTitles?.length ? standardTitles : ['Overall Champion', 'First Runner-Up', 'Second Runner-Up']).slice(0, 3),
    [standardTitles]
  );
  const [titleSlots, setTitleSlots] = useState(() => {
    const merged = [...baseStandards];
    const seen = new Set(merged.map((t) => t.toLowerCase()));
    scopedAwards.forEach((a) => {
      if (a?.title && !seen.has(a.title.toLowerCase())) {
        seen.add(a.title.toLowerCase());
        merged.push(a.title);
      }
    });
    return merged;
  });
  const [titleCount, setTitleCount] = useState(() => Math.max(3, titleSlots.length));
  const [titleCountInput, setTitleCountInput] = useState(() => String(Math.max(3, titleSlots.length)));
  const [titleMode, setTitleMode] = useState('VOTE'); // 'VOTE' | 'DIRECT'
  const [directAssignments, setDirectAssignments] = useState(() => {
    const initial = {};
    scopedAwards.forEach((a) => {
      if (a?.registrationId && a?.title && !initial[a.registrationId]) {
        initial[a.registrationId] = a.title;
      }
    });
    return initial;
  });
  const [allowRepeat, setAllowRepeat] = useState(false);

  const rankedParticipants = useMemo(
    () => (latestRankingRows || []).map((r) => ({ ...r.participant, rankPosition: r.position, rankTotal: r.total })).filter((p) => p?.id),
    [latestRankingRows]
  );
  const rankedIdSet = useMemo(() => new Set(rankedParticipants.map((p) => p.id)), [rankedParticipants]);

  // Title round pool: show Ranked participants in rank order first (if a Ranking round ran), then remaining pool participants
  const orderedTitlePool = useMemo(() => {
    if (rankedParticipants.length === 0) return poolParticipants;
    const poolById = new Map(poolParticipants.map((p) => [p.id, p]));
    const inPoolRanked = rankedParticipants.filter((p) => poolById.has(p.id));
    const remaining = poolParticipants.filter((p) => !rankedIdSet.has(p.id));
    return [...inPoolRanked, ...remaining];
  }, [rankedParticipants, rankedIdSet, poolParticipants]);

  const activePrizePool = useMemo(() => {
    if (prizeMode === 'FROM_RANKING') return rankedParticipants;
    // Admin Direct: show ranked first if available, followed by all remaining verified participants
    if (rankedParticipants.length === 0) return poolParticipants;
    return [
      ...rankedParticipants,
      ...poolParticipants.filter((p) => !rankedIdSet.has(p.id)),
    ];
  }, [prizeMode, rankedParticipants, rankedIdSet, poolParticipants]);

  const [placeCount, setPlaceCount] = useState(() => {
    const validSaved = savedPlacementIds.filter((id) => rankedIdSet.has(id) || poolParticipants.some((p) => p.id === id));
    if (validSaved.length > 0) return validSaved.length;
    return Math.min(3, rankedParticipants.length || poolParticipants.length);
  });
  const [places, setPlaces] = useState(() => {
    if (savedPlacementIds.length > 0) return savedPlacementIds;
    return rankedParticipants.slice(0, Math.min(3, rankedParticipants.length)).map((p) => p.id);
  });
  const [autoTopFromFirst, setAutoTopFromFirst] = useState(() => (
    savedQualifierIds.length === 0 || (savedPlacementIds[0] && savedQualifierIds.length === 1 && savedQualifierIds[0] === savedPlacementIds[0])
  ));
  const [topIds, setTopIds] = useState(() => {
    if (savedQualifierIds.length > 0) return savedQualifierIds;
    if (savedPlacementIds[0]) return [savedPlacementIds[0]];
    return rankedParticipants[0] ? [rankedParticipants[0].id] : [];
  });

  useEffect(() => {
    if (autoTopFromFirst) {
      setTopIds(places[0] ? [places[0]] : []);
    }
  }, [autoTopFromFirst, places]);

  const presets = [1, 3, 5, 10, 15, 20];

  const toggleId = (id) => {
    setPickedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const applyTitleCount = (next) => {
    const clamped = Math.max(1, Math.min(12, next));
    setTitleCount(clamped);
    setTitleCountInput(String(clamped));
    setTitleSlots((prev) => {
      const copy = [...prev];
      while (copy.length < clamped) {
        const idx = copy.length;
        copy.push(idx < baseStandards.length ? baseStandards[idx] : '');
      }
      return copy.slice(0, clamped);
    });
  };

  const handleTitleCountChange = (raw) => {
    setTitleCountInput(raw);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      const clamped = Math.min(12, parsed);
      setTitleCount(clamped);
      setTitleSlots((prev) => {
        const copy = [...prev];
        while (copy.length < clamped) {
          const idx = copy.length;
          copy.push(idx < baseStandards.length ? baseStandards[idx] : '');
        }
        return copy.slice(0, clamped);
      });
    }
  };

  const cleanTitles = useMemo(() => {
    const out = [];
    const seen = new Set();
    titleSlots.slice(0, titleCount).forEach((raw) => {
      const v = String(raw || '').trim();
      if (v && !seen.has(v.toLowerCase())) {
        seen.add(v.toLowerCase());
        out.push(v);
      }
    });
    return out;
  }, [titleSlots, titleCount]);

  // Clear direct assignments referencing titles that were removed/renamed
  useEffect(() => {
    const validSet = new Set(cleanTitles);
    setDirectAssignments((prev) => {
      let changed = false;
      const next = {};
      Object.entries(prev).forEach(([regId, t]) => {
        if (validSet.has(t)) next[regId] = t;
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [cleanTitles]);

  const ownerByTitle = useMemo(() => {
    const map = new Map();
    Object.entries(directAssignments).forEach(([regId, title]) => {
      if (title) map.set(title, regId);
    });
    return map;
  }, [directAssignments]);

  const startEliminationOrRanking = async () => {
    if (!pickedIds.length) return;
    const round = choice === 'ELIMINATION' ? 1 : 2;
    const payload = { round, participantIds: pickedIds };
    if (round === 1) {
      payload.selectionLimit = limitMode === 'none' ? null : Number(limit) || null;
    }
    const ok = await onStartHeat(payload);
    if (ok) onClose();
  };

  const sendTitleVote = async () => {
    if (!cleanTitles.length || !pickedIds.length) return;
    const ok = await onStartHeat({ round: 3, titles: cleanTitles, participantIds: pickedIds });
    if (ok) onClose();
  };

  const saveDirectTitles = async () => {
    setLocalError('');
    if (!onSaveScopeTitleAwards) return;
    const items = cleanTitles
      .map((t) => ({ title: t, registrationId: ownerByTitle.get(t), excludeFromFutureTitles: !allowRepeat }))
      .filter((item) => Boolean(item.registrationId));
    if (!items.length) {
      setLocalError('Select at least one title winner from the dropdown.');
      return;
    }
    const ok = await onSaveScopeTitleAwards(items, { replaceTitles: cleanTitles });
    if (ok) onClose();
  };

  const activePlaces = places.slice(0, placeCount);
  const filledPlaces = activePlaces.filter(Boolean);
  const hasPlaceGap = activePlaces.some((id, idx) => Boolean(id) && idx > 0 && !activePlaces[idx - 1]);
  const hasDuplicatePlace = filledPlaces.length !== new Set(filledPlaces).size;
  const placesReady = !hasPlaceGap && !hasDuplicatePlace;

  const saveCategoryPrizesAndTop = async () => {
    if (!onSaveCategoryPrizesAndQualifiers || !placesReady) return;
    const effectiveTopIds = autoTopFromFirst
      ? (filledPlaces[0] ? [filledPlaces[0]] : [])
      : (topIds.length > 0 ? topIds : (filledPlaces[0] ? [filledPlaces[0]] : []));
    const ok = await onSaveCategoryPrizesAndQualifiers(filledPlaces, effectiveTopIds);
    if (ok) onClose();
  };

  const sendTopPerformerVote = async () => {
    if (!judgeVoteIds.length) return;
    const ok = await onStartHeat({ round: 3, titles: ['Top Performer'], participantIds: judgeVoteIds });
    if (ok) onClose();
  };

  const titleLabel = !choice
    ? `Start Round ${roundNumber} — Choose Option`
    : choice === 'ELIMINATION'
      ? `Round ${roundNumber} · Elimination`
      : choice === 'RANKING'
        ? `Round ${roundNumber} · Ranking`
        : choice === 'CATEGORY_PRIZES'
          ? 'Category Prizes & Top Performers'
          : `Round ${roundNumber} · Title`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-2 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#1c1c1e] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.2em] text-[#F15A24] uppercase">{scopeTitle}</p>
            <h3 className="font-display text-xl font-extrabold text-white uppercase">{titleLabel}</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-full bg-white/10 p-2 text-zinc-300 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {!choice ? (
            <div className="space-y-2.5">
              <p className="text-xs text-zinc-400">Pick what the judges (or you) will do in Round {roundNumber}. You can repeat or skip any type anytime.</p>
              <button
                type="button"
                onClick={() => setChoice('ELIMINATION')}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-[#2c2c2e] p-4 text-left transition-all hover:border-[#F15A24]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F15A24]/15 text-[#F15A24]">
                  <Vote className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold text-white">Elimination (X Marks)</span>
                  <span className="block text-xs text-zinc-400">Judges mark X on their best trunks. Afterward, you decide who advances.</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setChoice('RANKING')}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-[#2c2c2e] p-4 text-left transition-all hover:border-[#F15A24]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-400">
                  <ListOrdered className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold text-white">Ranking (Points 1 to N)</span>
                  <span className="block text-xs text-zinc-400">Judges rank every trunk. Highest total places 1st.</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setChoice('TITLE')}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-[#2c2c2e] p-4 text-left transition-all hover:border-[#F15A24]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                  <Award className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold text-white">Title / Winner</span>
                  <span className="block text-xs text-zinc-400">Ask judges to vote, pick winner directly, or auto-assign from Ranking round.</span>
                </span>
              </button>

              {scope === 'CATEGORY' && (
                <button
                  type="button"
                  onClick={() => setChoice('CATEGORY_PRIZES')}
                  className="flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-[#2c2c2e] p-4 text-left transition-all hover:border-[#F15A24]"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                    <Crown className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold text-white">Category Prizes &amp; Top Performers</span>
                    <span className="block text-xs text-zinc-400">Pick 1st/2nd/3rd prizes &amp; Top Performer(s) for Finals from the Ranking round.</span>
                  </span>
                </button>
              )}
            </div>
          ) : choice === 'CATEGORY_PRIZES' ? (
            <>
              <button type="button" onClick={() => setChoice('')} className="text-xs font-bold text-[#F15A24] hover:underline">
                ← Change round type
              </button>

              <IosSegmentedControl
                value={prizeMode}
                onChange={setPrizeMode}
                options={[
                  { value: 'FROM_RANKING', label: 'From Ranking' },
                  { value: 'ADMIN_DIRECT', label: 'Admin Direct' },
                  { value: 'JUDGES_VOTE', label: 'Judges Vote' },
                ]}
              />

              {prizeMode === 'FROM_RANKING' && rankedParticipants.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/10 p-6 text-center text-xs text-amber-100">
                  <Crown className="mx-auto h-8 w-8 text-amber-300" />
                  <p className="mt-2 text-sm font-bold text-white">No Ranking Round Completed Yet</p>
                  <p className="mt-1 text-zinc-300">
                    Run a Ranking round first, or switch to <strong>Admin Direct</strong> or <strong>Judges Vote</strong> above.
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <GhostButton onClick={() => setChoice('RANKING')}>
                      Switch to Ranking Round →
                    </GhostButton>
                    <PrimaryButton onClick={() => setPrizeMode('ADMIN_DIRECT')}>
                      Pick Directly (Admin)
                    </PrimaryButton>
                  </div>
                </div>
              ) : prizeMode === 'JUDGES_VOTE' ? (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-white/10 bg-[#141416] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">Judges Vote for Top Performer</p>
                        <p className="text-[11px] text-zinc-400">
                          Pool: <strong className="text-[#F15A24]">{judgeVotePoolLabel}</strong> · Highest votes wins (ties can be re-voted or decided by Admin).
                        </p>
                      </div>
                      <div className="flex gap-1.5 text-[11px] font-bold">
                        <button type="button" onClick={() => setJudgeVoteIds(judgeVoteTopParticipants.map((p) => p.id))} className="rounded-lg bg-white/10 px-2.5 py-1 text-zinc-200">Reset Pool</button>
                        <button type="button" onClick={() => setJudgeVoteIds([])} className="rounded-lg bg-white/5 px-2.5 py-1 text-zinc-400">Clear</button>
                      </div>
                    </div>
                    <div className="mt-3 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                      {judgeVoteTopParticipants.map((p) => {
                        const on = judgeVoteIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setJudgeVoteIds((prev) => prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id])}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${on ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-500 opacity-60'}`}
                          >
                            #{p.trunkNumber} {p.participantName}
                          </button>
                        );
                      })}
                    </div>
                    {judgesCount === 0 && (
                      <div className="mt-3"><Banner tone="error">No judges assigned yet. Add a judge in Judges &amp; Links first.</Banner></div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-white/10 bg-[#141416] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">
                          {prizeMode === 'FROM_RANKING' ? 'Category Places (from Ranking Round)' : 'Category Places (Optional · All Verified)'}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {prizeMode === 'FROM_RANKING'
                            ? `Only the ${rankedParticipants.length} participant(s) from the Ranking round appear here.`
                            : `Showing all ${activePrizePool.length} verified participant(s) in ${scopeTitle}.`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {rankedParticipants.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const count = Math.max(1, placeCount || Math.min(3, rankedParticipants.length));
                              setPlaceCount(count);
                              setPlaces(rankedParticipants.slice(0, count).map((p) => p.id));
                            }}
                            className="rounded-lg border border-[#F15A24]/40 bg-[#F15A24]/15 px-2.5 py-1 text-[11px] font-bold text-[#F15A24]"
                          >
                            Fill Rank Order
                          </button>
                        )}
                        <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                          Places:
                          <input
                            type="number"
                            min="0"
                            max={activePrizePool.length}
                            value={placeCount}
                            onChange={(e) => {
                              const n = Math.max(0, Math.min(activePrizePool.length, Number(e.target.value) || 0));
                              setPlaceCount(n);
                              setPlaces((prev) => prev.slice(0, n));
                            }}
                            className="h-8 w-14 rounded-lg border border-white/20 bg-[#222222] px-2 text-center text-xs font-bold text-white"
                          />
                        </label>
                      </div>
                    </div>
                    {placeCount > 0 && (
                      <div className="mt-3 space-y-2">
                        {Array.from({ length: placeCount }, (_, idx) => (
                          <label key={idx} className="block text-xs text-zinc-300">
                            {ordinal(idx + 1)} Place
                            <select
                              value={places[idx] || ''}
                              disabled={idx > 0 && !places[idx - 1]}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPlaces((prev) => {
                                  const next = [...prev];
                                  next[idx] = val;
                                  if (!val) next.splice(idx + 1);
                                  return next;
                                });
                              }}
                              className="mt-1 h-10 w-full rounded-xl border border-white/20 bg-[#2c2c2e] px-3 text-xs text-white disabled:opacity-50"
                            >
                              <option value="">Choose participant…</option>
                              {activePrizePool
                                .filter((p) => p.id === places[idx] || !activePlaces.includes(p.id))
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.rankPosition ? `${ordinal(p.rankPosition)} (Pts ${p.rankTotal}) · ` : ''}#{p.trunkNumber} {p.participantName}
                                  </option>
                                ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-[#F15A24]/30 bg-[#F15A24]/5 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">Top Performer(s) for Finals ({topIds.length} selected)</p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          {autoTopFromFirst
                            ? 'Automatic: 1st Place automatically becomes Top Performer for Finals.'
                            : `Manual: tap who advances from ${scopeTitle} into Finals.`}
                        </p>
                      </div>
                      <div className="flex gap-1.5 text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => setAutoTopFromFirst(true)}
                          className={`rounded-lg border px-2.5 py-1 ${autoTopFromFirst ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-300'}`}
                        >
                          Auto (1st Place)
                        </button>
                        <button
                          type="button"
                          onClick={() => setAutoTopFromFirst(false)}
                          className={`rounded-lg border px-2.5 py-1 ${!autoTopFromFirst ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-300'}`}
                        >
                          Manual Pick
                        </button>
                      </div>
                    </div>
                    <div className="mt-2.5 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                      {activePrizePool.map((p) => {
                        const on = topIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setAutoTopFromFirst(false);
                              setTopIds((prev) => prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]);
                            }}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${on ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-300'}`}
                          >
                            {p.rankPosition ? `${ordinal(p.rankPosition)} · ` : ''}#{p.trunkNumber} {p.participantName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : choice !== 'TITLE' ? (
            <>
              <button type="button" onClick={() => setChoice('')} className="text-xs font-bold text-[#F15A24] hover:underline">
                ← Change round type
              </button>

              {choice === 'ELIMINATION' && (
                <div>
                  <p className="mb-1.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
                    How many X marks can each judge give?
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {presets.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => { setLimitMode('custom'); setLimit(String(n)); }}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
                          limitMode === 'custom' && limit === String(n) ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-300'
                        }`}
                      >
                        Up to {n}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => { setLimitMode('none'); setLimit(''); }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
                        limitMode === 'none' ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-300'
                      }`}
                    >
                      No limit
                    </button>
                    <input
                      type="number"
                      min="1"
                      value={limitMode === 'custom' ? limit : ''}
                      onChange={(e) => { setLimitMode('custom'); setLimit(e.target.value); }}
                      placeholder="Custom"
                      className="h-8 w-24 rounded-xl border border-white/15 bg-[#141416] px-2.5 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
                    Participants in this round ({pickedIds.length}/{poolParticipants.length})
                  </p>
                  <div className="flex gap-1.5 text-[11px] font-bold">
                    <button type="button" onClick={() => setPickedIds(poolParticipants.map((p) => p.id))} className="rounded-lg bg-white/10 px-2.5 py-1 text-zinc-200">All</button>
                    <button type="button" onClick={() => setPickedIds([])} className="rounded-lg bg-white/5 px-2.5 py-1 text-zinc-400">Clear</button>
                  </div>
                </div>
                <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-white/10 bg-[#141416] p-3">
                  {poolParticipants.map((p) => {
                    const on = pickedIds.includes(p.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => toggleId(p.id)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-all ${
                          on ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-500 opacity-60'
                        }`}
                      >
                        #{p.trunkNumber} {p.participantName}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">Tap any athlete to include or exclude them.</p>
              </div>

              {judgesCount === 0 && (
                <Banner tone="error">No judges assigned yet. Add a judge in Judges &amp; Links first.</Banner>
              )}
            </>
          ) : (
            <>
              <button type="button" onClick={() => setChoice('')} className="text-xs font-bold text-[#F15A24] hover:underline">
                ← Change round type
              </button>

              {/* 1. How many titles & standard + custom title names */}
              <div className="space-y-3 rounded-2xl border border-white/10 bg-[#141416] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">1. How many titles?</p>
                    <p className="text-[11px] text-zinc-400">3 standard titles by default. Add more anytime.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-zinc-400">Custom:</span>
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={titleCountInput}
                      onChange={(e) => handleTitleCountChange(e.target.value)}
                      onBlur={() => applyTitleCount(Number.parseInt(titleCountInput, 10) || titleCount || 3)}
                      placeholder="3"
                      className="h-9 w-20 rounded-xl border border-white/15 bg-[#2c2c2e] px-3 text-center text-sm font-extrabold text-white focus:border-[#F15A24] focus:outline-none"
                      aria-label="Number of titles"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  {titleSlots.slice(0, titleCount).map((slotVal, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className={`w-11 shrink-0 rounded-lg px-2 py-1.5 text-center text-[11px] font-extrabold ${
                        idx === 0 ? 'bg-[#F15A24]/20 text-[#F15A24]' : 'bg-white/5 text-zinc-400'
                      }`}>
                        {ordinal(idx + 1)}
                      </span>
                      <input
                        type="text"
                        value={slotVal}
                        onChange={(e) => {
                          const v = e.target.value;
                          setTitleSlots((prev) => prev.map((item, i) => (i === idx ? v : item)));
                        }}
                        placeholder={idx < baseStandards.length ? baseStandards[idx] : 'Enter custom title (e.g. Title winner)'}
                        className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-[#2c2c2e] px-3 text-xs font-bold text-white placeholder:text-zinc-500 focus:border-[#F15A24] focus:outline-none"
                      />
                      {idx < baseStandards.length && slotVal.trim() === '' && (
                        <button
                          type="button"
                          onClick={() => setTitleSlots((prev) => prev.map((item, i) => (i === idx ? baseStandards[idx] : item)))}
                          className="shrink-0 rounded-xl bg-white/10 px-2.5 py-2 text-[11px] font-bold text-zinc-200"
                        >
                          Use {baseStandards[idx]}
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-zinc-400">
                    {cleanTitles.length} active title{cleanTitles.length === 1 ? '' : 's'} in dropdowns
                  </span>
                  <button
                    type="button"
                    onClick={() => applyTitleCount(titleCount + 1)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#F15A24]/40 bg-[#F15A24]/10 px-3 py-1.5 text-[11px] font-bold text-[#F15A24] hover:bg-[#F15A24]/20"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Custom Title
                  </button>
                </div>
              </div>

              {/* 2. Ask Judges vs Pick Directly (iOS Segmented Control) */}
              <div>
                <p className="mb-1.5 text-xs font-bold text-white">2. How do you want to decide?</p>
                <IosSegmentedControl
                  value={titleMode}
                  onChange={setTitleMode}
                  options={[
                    { value: 'VOTE', label: 'Ask Judges (One Round)' },
                    { value: 'DIRECT', label: 'Pick Directly' },
                  ]}
                />
              </div>

              {titleMode === 'VOTE' && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-bold text-white">Competing trunks ({pickedIds.length}/{orderedTitlePool.length})</span>
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => setPickedIds(orderedTitlePool.map((p) => p.id))} className="rounded-lg bg-white/10 px-2 py-0.5 text-[11px] text-zinc-200">All</button>
                        <button type="button" onClick={() => setPickedIds([])} className="rounded-lg bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">Clear</button>
                      </div>
                    </div>
                    <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-white/10 bg-[#141416] p-3">
                      {orderedTitlePool.map((p) => {
                        const on = pickedIds.includes(p.id);
                        return (
                          <button
                            type="button"
                            key={p.id}
                            onClick={() => toggleId(p.id)}
                            className={`rounded-xl border px-2.5 py-1 text-xs font-bold ${on ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#2c2c2e] text-zinc-500 opacity-60'}`}
                          >
                            {p.rankPosition ? `${ordinal(p.rankPosition)} · ` : ''}#{p.trunkNumber} {p.participantName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
              )}

              {titleMode === 'DIRECT' && (
                <div className="space-y-3 rounded-2xl border border-white/10 bg-[#141416] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-white">
                      Assign titles beside each performer ({ownerByTitle.size}/{cleanTitles.length} assigned)
                    </p>
                    {rankedParticipants.length > 0 && (
                      <span className="rounded-full bg-[#F15A24]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#F15A24]">
                        Sorted by Ranking Round
                      </span>
                    )}
                  </div>

                  {orderedTitlePool.length === 0 ? (
                    <p className="text-xs text-zinc-400">No verified performers available yet.</p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {orderedTitlePool.map((p) => {
                        const currentTitle = directAssignments[p.id] || '';
                        return (
                          <div
                            key={p.id}
                            className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border p-2.5 transition-all ${
                              currentTitle
                                ? 'border-[#F15A24]/50 bg-[#F15A24]/10'
                                : 'border-white/10 bg-[#2c2c2e]'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              {p.rankPosition && (
                                <span className="shrink-0 rounded-lg bg-[#F15A24]/20 px-2 py-1 text-[11px] font-extrabold text-[#F15A24]">
                                  {ordinal(p.rankPosition)}
                                </span>
                              )}
                              <TrunkBadge value={p.trunkNumber} size="sm" />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-white">{p.participantName}</p>
                                <p className="truncate text-[10px] text-zinc-400">
                                  {p.categoryName || p.gymName || 'Top Performer'}
                                  {p.rankTotal != null ? ` · ${p.rankTotal} pts` : ''}
                                </p>
                              </div>
                            </div>

                            <select
                              value={currentTitle}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDirectAssignments((prev) => {
                                  const next = { ...prev };
                                  if (!val) delete next[p.id];
                                  else next[p.id] = val;
                                  return next;
                                });
                              }}
                              className="h-10 min-w-44 rounded-xl border border-white/15 bg-[#141416] px-2.5 text-xs font-bold text-white focus:border-[#F15A24] focus:outline-none"
                            >
                              <option value="">— No title —</option>
                              {cleanTitles.map((t) => {
                                const takenById = ownerByTitle.get(t);
                                const takenOther = takenById && takenById !== p.id;
                                const otherP = takenOther ? orderedTitlePool.find((x) => x.id === takenById) : null;
                                return (
                                  <option key={t} value={t} disabled={Boolean(takenOther)}>
                                    {t}{takenOther ? ` (Assigned to #${otherP?.trunkNumber ?? '?'})` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <label className="flex items-center gap-2 border-t border-white/10 pt-2.5 text-xs text-zinc-300">
                    <input type="checkbox" checked={allowRepeat} onChange={(e) => setAllowRepeat(e.target.checked)} className="h-4 w-4 accent-[#F15A24]" />
                    Allow these winners to compete in future Title rounds
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        {(localError || actionError) && (
          <div className="border-t border-white/[0.08] px-5 pt-3">
            <Banner tone="error">{localError || actionError}</Banner>
          </div>
        )}

        {choice && (
          <div className="flex justify-end gap-2 border-t border-white/[0.08] px-5 py-3.5">
            <GhostButton onClick={onClose}>Cancel</GhostButton>
            {choice === 'CATEGORY_PRIZES' ? (
              prizeMode === 'JUDGES_VOTE' ? (
                <PrimaryButton disabled={busy || judgesCount === 0 || judgeVoteIds.length === 0} onClick={sendTopPerformerVote}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Send to Judges
                </PrimaryButton>
              ) : (prizeMode === 'ADMIN_DIRECT' || rankedParticipants.length > 0) && (
                <PrimaryButton disabled={busy || !placesReady} onClick={saveCategoryPrizesAndTop}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Save Prizes &amp; Top Performer
                </PrimaryButton>
              )
            ) : choice !== 'TITLE' ? (
              <PrimaryButton
                disabled={busy || judgesCount === 0 || pickedIds.length === 0 || (choice === 'ELIMINATION' && limitMode === 'custom' && !(Number(limit) >= 1))}
                onClick={startEliminationOrRanking}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Send to Judges
              </PrimaryButton>
            ) : titleMode === 'VOTE' ? (
              <PrimaryButton disabled={busy || judgesCount === 0 || cleanTitles.length === 0 || pickedIds.length === 0} onClick={sendTitleVote}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Send {cleanTitles.length} Title{cleanTitles.length === 1 ? '' : 's'} to Judges
              </PrimaryButton>
            ) : (
              <PrimaryButton disabled={busy || ownerByTitle.size === 0} onClick={saveDirectTitles}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save Winners ({ownerByTitle.size})
              </PrimaryButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Single Round Result Card (Elimination, Ranking, or Title)
// ---------------------------------------------------------------------------
function RoundResultCard({
  roundEntry,
  defaultExpanded,
  judges,
  heats,
  openHeat,
  busy,
  isCategoryScope = false,
  currentQualifierIds = [],
  scopedAwards = [],
  onAdvance,
  onSaveVoteTotals,
  onSaveRanking,
  onTiebreak,
  onCompare,
  onSaveAllTitleAwards,
  onConfirmTopPerformer,
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded, roundEntry.heatId, roundEntry.results?.tiebreakHeatIds?.length]);

  const { roundNumber, heatId, round, results, advancementIds, decisionSaved, status } = roundEntry;
  const isElim = round === 1;
  const isRank = round === 2;
  const titlesList = roundEntry.titles || [];
  const typeLabel = isElim
    ? 'Elimination'
    : isRank
      ? 'Ranking'
      : titlesList.length > 1
        ? `Titles (${titlesList.length} titles)`
        : `Title (${titlesList[0] || ''})`;

  const savedByTitle = useMemo(() => {
    const map = new Map();
    scopedAwards.forEach((a) => {
      if (a?.title && a?.registrationId) map.set(a.title.toLowerCase(), a);
    });
    return map;
  }, [scopedAwards]);

  const round3AllSaved = !isElim && !isRank && Array.isArray(results) && results.length > 0 && results.every((t) => (
    isCategoryScope && t.title.toLowerCase() === 'top performer'
      ? currentQualifierIds.length > 0
      : savedByTitle.has(t.title.toLowerCase())
  ));

  // Pre-check top `target` rows for Elimination, or all ranked rows for Ranking until saved.
  const defaultAdvance = useMemo(() => {
    if (!results) return [];
    if (decisionSaved) return advancementIds;
    if (isElim) {
      const activeRows = results.rows.filter((r) => !r.eliminated);
      if (roundEntry.target && roundEntry.target > 0) {
        return activeRows.slice(0, roundEntry.target).map((r) => r.registrationId);
      }
      return activeRows.filter((r) => r.votes > 0).map((r) => r.registrationId);
    }
    if (isRank) {
      return results.rows.map((r) => r.registrationId);
    }
    return [];
  }, [results, decisionSaved, advancementIds, isElim, isRank, roundEntry.target]);

  const [picked, setPicked] = useState(() => new Set(defaultAdvance));
  const [compareIds, setCompareIds] = useState([]);
  const [titleWinners, setTitleWinners] = useState({});

  useEffect(() => {
    setPicked(new Set(defaultAdvance));
    setCompareIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heatId, decisionSaved, advancementIds.join(','), results?.tiebreakHeatIds?.length]);

  const pickedList = [...picked];
  const advChanged = !decisionSaved || pickedList.length !== advancementIds.length || pickedList.some((id) => !advancementIds.includes(id));

  return (
    <div className={`overflow-hidden rounded-2xl border ${status === 'OPEN' ? 'border-amber-500/50' : 'border-white/[0.08]'} bg-[#1c1c1e]`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-white/[0.03]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-[#F15A24]/15 px-2 py-0.5 text-[11px] font-bold text-[#F15A24]">Round {roundNumber}</span>
            <p className="truncate text-sm font-bold text-white">{typeLabel}</p>
            {status === 'OPEN' ? (
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">Live</span>
            ) : decisionSaved || round3AllSaved ? (
              <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                {round3AllSaved ? 'Saved ✓' : `${advancementIds.length} advancing`}
              </span>
            ) : (
              <span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] font-bold text-blue-300">Results ready</span>
            )}
          </div>
        </div>
        {expanded ? <ChevronUp className="h-4 w-4 text-zinc-400" /> : <ChevronDown className="h-4 w-4 text-zinc-400" />}
      </button>

      {expanded && results && (
        <div className="border-t border-white/[0.06] p-4">
          {/* ELIMINATION RESULT */}
          {isElim && (
            <>
              {results.tieGroups?.length > 0 && (
                <div className="mb-3 space-y-2">
                  {results.tieGroups.map((g) => (
                    <div key={g.position} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                      <AlertTriangle className="h-4 w-4 text-amber-300" />
                      <span>
                        <strong>Tie at pos {g.position}:</strong>{' '}
                        {g.registrationIds.map((id) => `#${results.rows.find((r) => r.registrationId === id)?.participant?.trunkNumber}`).join(', ')}
                      </span>
                      <GhostButton className="ml-auto border-amber-500/40 text-amber-200" disabled={busy || Boolean(openHeat)} onClick={() => onTiebreak(1, heatId, g, results)}>
                        <Swords className="h-3.5 w-3.5" /> Tie-break
                      </GhostButton>
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] font-bold tracking-wider text-zinc-500 uppercase">
                    <tr>
                      <th className="px-2 py-2">Keep / Next</th>
                      <th className="px-2 py-2">Compare</th>
                      <th className="px-2 py-2">Pos</th>
                      <th className="px-2 py-2">Trunk</th>
                      <th className="px-2 py-2">Participant</th>
                      <th className="px-2 py-2 text-center">Judges</th>
                      <th className="px-2 py-2 text-center">Final</th>
                      <th className="px-2 py-2">Marked by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {results.rows.map((row) => (
                      <tr key={row.registrationId} className={row.eliminated ? 'opacity-50' : row.isTied ? 'bg-amber-500/[0.06]' : row.position === 1 ? 'bg-emerald-500/[0.06]' : ''}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={picked.has(row.registrationId)}
                            onChange={() => setPicked((prev) => {
                              const next = new Set(prev);
                              if (next.has(row.registrationId)) next.delete(row.registrationId);
                              else next.add(row.registrationId);
                              return next;
                            })}
                            className="h-5 w-5 accent-[#F15A24]"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={compareIds.includes(row.registrationId)}
                            onChange={() => setCompareIds((prev) => prev.includes(row.registrationId) ? prev.filter((id) => id !== row.registrationId) : [...prev, row.registrationId])}
                            className="h-5 w-5 accent-amber-400"
                          />
                        </td>
                        <td className="px-2 py-2 font-display text-base font-bold text-white">
                          {row.eliminated ? <span className="text-xs text-red-400">OUT</span> : row.position}
                        </td>
                        <td className="px-2 py-2"><TrunkBadge value={row.participant?.trunkNumber} size="sm" /></td>
                        <td className="px-2 py-2 font-bold text-white">{row.participant?.participantName}</td>
                        <td className="px-2 py-2 text-center font-bold text-zinc-300">{row.judgeVotes}</td>
                        <td className="px-2 py-2 text-center font-display text-lg font-extrabold text-[#F15A24]">{row.votes}</td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap gap-1">
                            {judges.map((j, ji) => (
                              <span key={j.id} className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${row.votedByJudgeIds.includes(j.id) ? 'bg-[#F15A24]/20 text-[#F15A24]' : 'bg-white/[0.04] text-zinc-600'}`}>
                                J{ji + 1}{row.votedByJudgeIds.includes(j.id) ? ' ✕' : ''}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#141416] p-3">
                <span className="flex-1 text-xs text-zinc-300">Tick 2+ in Compare to re-judge just those trunks.</span>
                <GhostButton disabled={busy || Boolean(openHeat) || compareIds.length < 2} onClick={() => onCompare(1, heatId, compareIds, results)}>
                  <Swords className="h-3.5 w-3.5" /> Compare selected ({compareIds.length})
                </GhostButton>
              </div>

              <AdminVoteControls heatId={heatId} rows={results.rows} busy={busy || Boolean(openHeat)} onSave={onSaveVoteTotals} />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/10 p-3.5">
                <p className="text-xs text-white">
                  <strong>{pickedList.length}</strong> participant(s) ticked to continue to the next round.
                </p>
                <PrimaryButton disabled={busy || Boolean(openHeat) || !advChanged} onClick={() => onAdvance(heatId, pickedList)}>
                  <CheckCircle2 className="h-4 w-4" /> {decisionSaved ? 'Update Who Advances' : 'Save Who Advances'}
                </PrimaryButton>
              </div>
            </>
          )}

          {/* RANKING RESULT */}
          {isRank && (
            <>
              {results.tieGroups?.map((g) => (
                <div key={g.position} className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  <AlertTriangle className="h-4 w-4 text-amber-300" />
                  <span>
                    <strong>Same points at pos {g.position}:</strong>{' '}
                    {g.registrationIds.map((id) => `#${results.rows.find((r) => r.registrationId === id)?.participant?.trunkNumber}`).join(', ')}
                  </span>
                  <GhostButton className="ml-auto border-amber-500/40 text-amber-200" disabled={busy || Boolean(openHeat)} onClick={() => onTiebreak(2, heatId, g, results)}>
                    <Swords className="h-3.5 w-3.5" /> Re-rank tied
                  </GhostButton>
                </div>
              ))}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] font-bold tracking-wider text-zinc-500 uppercase">
                    <tr>
                      <th className="px-2 py-2">Next</th>
                      <th className="px-2 py-2">Compare</th>
                      <th className="px-2 py-2">Pos</th>
                      <th className="px-2 py-2">Trunk</th>
                      <th className="px-2 py-2">Participant</th>
                      {judges.map((j, i) => (
                        <th key={j.id} className="px-2 py-2 text-center">J{i + 1}</th>
                      ))}
                      <th className="px-2 py-2 text-center">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {results.rows.map((row) => (
                      <tr key={row.registrationId} className={row.isTied ? 'bg-amber-500/[0.06]' : row.position === 1 ? 'bg-emerald-500/[0.06]' : ''}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={picked.has(row.registrationId)}
                            onChange={() => setPicked((prev) => {
                              const next = new Set(prev);
                              if (next.has(row.registrationId)) next.delete(row.registrationId);
                              else next.add(row.registrationId);
                              return next;
                            })}
                            className="h-5 w-5 accent-[#F15A24]"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={compareIds.includes(row.registrationId)}
                            onChange={() => setCompareIds((prev) => prev.includes(row.registrationId) ? prev.filter((id) => id !== row.registrationId) : [...prev, row.registrationId])}
                            className="h-5 w-5 accent-amber-400"
                          />
                        </td>
                        <td className="px-2 py-2 font-display text-lg font-extrabold text-white">{ordinal(row.position)}</td>
                        <td className="px-2 py-2"><TrunkBadge value={row.participant?.trunkNumber} size="sm" /></td>
                        <td className="px-2 py-2 font-bold text-white">{row.participant?.participantName}</td>
                        {judges.map((j) => (
                          <td key={j.id} className="px-2 py-2 text-center text-zinc-300">{row.ranksByJudge[j.id] ?? '—'}</td>
                        ))}
                        <td className="px-2 py-2 text-center font-display text-lg font-bold text-[#F15A24]">{row.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#141416] p-3">
                <GhostButton disabled={busy || Boolean(openHeat) || compareIds.length < 2} onClick={() => onCompare(2, heatId, compareIds, results)}>
                  <Swords className="h-3.5 w-3.5" /> Compare selected ({compareIds.length})
                </GhostButton>
              </div>

              <AdminRankingControls heatId={heatId} rows={results.rows} busy={busy || Boolean(openHeat)} onSave={onSaveRanking} />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F15A24]/30 bg-[#F15A24]/10 p-3">
                <span className="text-xs text-white">
                  <strong>{pickedList.length}</strong> ticked participant(s) for the next round.
                </span>
                <PrimaryButton disabled={busy || Boolean(openHeat) || !advChanged} onClick={() => onAdvance(heatId, pickedList)}>
                  <CheckCircle2 className="h-4 w-4" /> {decisionSaved ? 'Update Saved Round' : 'Save for Next Round'}
                </PrimaryButton>
              </div>
            </>
          )}

          {/* TITLE VOTE RESULT */}
          {!isElim && !isRank && Array.isArray(results) && (() => {
            const isTopVote = results.length === 1 && isCategoryScope && results[0].title.toLowerCase() === 'top performer';
            const getChosenId = (t) => titleWinners[t.title] ?? (
              isTopVote
                ? currentQualifierIds.find((id) => t.votes.some((vote) => vote.registrationId === id))
                : savedByTitle.get(t.title.toLowerCase())?.registrationId
            ) ?? '';
            const batchItems = results
              .map((t) => ({
                title: t.title,
                registrationId: getChosenId(t),
                excludeFromFutureTitles: savedByTitle.get(t.title.toLowerCase())?.excludeFromFutureTitles ?? true,
              }))
              .filter((item) => Boolean(item.registrationId));

            return (
              <div className="space-y-3">
                <JudgeSubmissionTable
                  results={results}
                  submissions={heats.find((heat) => heat.id === heatId)?.submissions || []}
                  judges={judges}
                  label="Judges’ submitted results"
                />
                {results.map((t, tIdx) => {
                  const chosenId = getChosenId(t);
                  const alreadySaved = isTopVote
                    ? currentQualifierIds.length > 0
                    : savedByTitle.has(t.title.toLowerCase());
                  return (
                    <div key={t.title} className="rounded-2xl border border-white/10 bg-[#141416] p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-[#F15A24]/15 px-2 py-0.5 text-[10px] font-extrabold text-[#F15A24]">
                            {isTopVote ? 'TOP' : ordinal(tIdx + 1)}
                          </span>
                          <h4 className="font-display text-lg font-extrabold text-white uppercase">{t.title}</h4>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {t.isTied && (
                            <GhostButton
                              disabled={busy || Boolean(openHeat)}
                              onClick={() => onTiebreak(3, heatId, { registrationIds: t.tieRegistrationIds }, t)}
                              className="border-amber-500/40 px-2.5 py-1 text-[11px] text-amber-200"
                            >
                              <Swords className="h-3 w-3" /> Re-vote tied
                            </GhostButton>
                          )}
                          {alreadySaved ? (
                            <span className="rounded-full bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-300">Saved ✓</span>
                          ) : t.isTied ? (
                            <span className="rounded-full bg-amber-500/20 px-2.5 py-1 text-[10px] font-bold text-amber-300">Tie</span>
                          ) : null}
                        </div>
                      </div>

                      <TitleVoteTable rows={t.votes} label="Vote totals" />
                      {t.tiebreaks?.map((tie, index) => (
                        <div key={tie.heatId}>
                          <JudgeSubmissionTable
                            results={[{ title: t.title, votes: tie.votes }]}
                            submissions={heats.find((heat) => heat.id === tie.heatId)?.submissions || []}
                            judges={judges}
                            label={`Re-vote ${index + 1} · Judges’ submitted results`}
                          />
                          <TitleVoteTable rows={tie.votes} label={`Re-vote ${index + 1} totals`} />
                        </div>
                      ))}

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <label htmlFor={`declare-${heatId}-${tIdx}`} className="text-[11px] font-bold text-zinc-300">
                          {isTopVote ? 'Admin: Confirm Top Performer' : 'Admin: Declare title winner'}
                        </label>
                        <select
                          id={`declare-${heatId}-${tIdx}`}
                          value={chosenId}
                          onChange={(e) => setTitleWinners((prev) => ({ ...prev, [t.title]: e.target.value }))}
                          className="h-10 min-w-48 flex-1 rounded-xl border border-white/15 bg-[#1c1c1e] px-3 text-xs font-bold text-white focus:border-[#F15A24] focus:outline-none"
                        >
                          <option value="">Select participant…</option>
                          {t.votes.map((v) => (
                            <option key={v.registrationId} value={v.registrationId}>
                              #{v.participant?.trunkNumber} {v.participant?.participantName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}

                {/* Single Unified Save Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5">
                  <div className="text-xs text-white">
                    {isTopVote ? (
                      <strong>Confirm Top Performer for Finals</strong>
                    ) : (
                      <>
                        <strong>Admin declarations ({batchItems.length}/{results.length} selected)</strong>
                        <span className="block text-[11px] text-zinc-300">
                          Save the selected titles to the Championship Scoreboard below.
                        </span>
                      </>
                    )}
                  </div>
                  {isTopVote ? (
                    <PrimaryButton
                      disabled={busy || Boolean(openHeat) || !batchItems[0]?.registrationId}
                      onClick={() => onConfirmTopPerformer && batchItems[0]?.registrationId && onConfirmTopPerformer([batchItems[0].registrationId])}
                    >
                      <CheckCircle2 className="h-4 w-4" /> Confirm Top Performer
                    </PrimaryButton>
                  ) : (
                    <PrimaryButton
                      disabled={busy || Boolean(openHeat) || batchItems.length === 0}
                      onClick={async () => {
                        if (!onSaveAllTitleAwards) return;
                        const ok = await onSaveAllTitleAwards(batchItems, { merge: true });
                        if (ok) setTitleWinners({});
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" /> Declare Titles ({batchItems.length})
                    </PrimaryButton>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Unified RoundRunnerView (for CATEGORY or FINALS)
// ---------------------------------------------------------------------------
export function RoundRunnerView({
  scope, // 'CATEGORY' | 'FINALS'
  competition,
  category = null,
  division = null,
  dash,
  busy,
  onBack,
  onGoCheckIn,
  onGoResults,
  onOpenHeat,
  onCloseHeat,
  onReopenHeat,
  onCancelHeat,
  onUnlockSheet,
  onAdvance,
  onSaveVoteTotals,
  onSaveRanking,
  onQualify,
  onSavePlacements,
  onSaveCategoryPrizes,
  onSaveTitleAwards,
  onReset,
  actionError = '',
}) {
  const { judges, openHeat, titleAwards = [], standardTitles = [] } = dash;
  const [startOpen, setStartOpen] = useState(false);
  const [startInitialChoice, setStartInitialChoice] = useState('');
  const [showLineup, setShowLineup] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  // Scope-specific participants
  const allVerifiedTrunked = useMemo(
    () => (dash.eligibleParticipants || []).filter((p) => p.trunkNumber != null),
    [dash.eligibleParticipants]
  );

  const categoryVerified = useMemo(() => {
    if (!division) return [];
    return allVerifiedTrunked.filter((p) => p.categoryId === division.categoryId);
  }, [allVerifiedTrunked, division]);

  const finalistKey = (dash.finals?.finalists || []).map((p) => p.id).join(',');
  const [finalsPickedIds, setFinalsPickedIds] = useState(() => (
    dash.finals?.finalists?.length ? dash.finals.finalists.map((p) => p.id) : []
  ));
  useEffect(() => {
    if (scope !== 'FINALS') return;
    if (finalistKey) {
      setFinalsPickedIds(finalistKey.split(','));
    }
  }, [scope, finalistKey]);

  const poolParticipants = scope === 'CATEGORY' ? categoryVerified : allVerifiedTrunked;
  const activeFinalsPool = allVerifiedTrunked.filter((p) => finalsPickedIds.includes(p.id));
  const rounds = scope === 'CATEGORY' ? (division?.rounds || []) : (dash.finals?.rounds || []);
  const scopedAwards = scope === 'CATEGORY'
    ? (division?.categoryTitleAwards || [])
    : (dash.overallTitleAwards || []);

  // Default participants for NEXT round: latest saved advancement -> else pool
  const latestWithAdv = [...rounds].reverse().find((r) => r.decisionSaved && r.advancementIds?.length > 0);
  const defaultNextIds = latestWithAdv
    ? latestWithAdv.advancementIds
    : (scope === 'CATEGORY' ? categoryVerified.map((p) => p.id) : activeFinalsPool.map((p) => p.id));

  // Latest Ranking round rows (for Title / Category Prizes)
  const latestRankingRound = [...rounds].reverse().find((r) => r.round === 2 && r.status === 'CLOSED' && r.results?.rows?.length);
  const latestRankingRows = latestRankingRound?.results?.rows || [];

  // Hide/lock Start Round 2, 3... until Save Who Advances / Save for Next Round is clicked on latest closed Elimination/Ranking round.
  const latestClosedRound = [...rounds].reverse().find((r) => r.status === 'CLOSED');
  const needsAdvanceSave = Boolean(latestClosedRound && (latestClosedRound.round === 1 || latestClosedRound.round === 2) && !latestClosedRound.decisionSaved);
  const hasTopPerformer = scope === 'CATEGORY' && (division?.qualifiers?.length || 0) > 0;
  const canShowStartButton = !openHeat && !needsAdvanceSave && judges.length > 0 && (scope === 'CATEGORY' ? categoryVerified.length > 0 : poolParticipants.length > 0);

  // Pool for Top Performer Judges Vote inside a Category:
  // If after Ranking round -> ONLY Ranking round participants;
  // Else if after Elimination round -> ONLY Elimination selected participants;
  // Else -> ALL verified participants of the category.
  const { judgeVoteTopParticipants, judgeVotePoolLabel } = useMemo(() => {
    if (scope !== 'CATEGORY') return { judgeVoteTopParticipants: [], judgeVotePoolLabel: '' };
    const verifiedById = new Map(categoryVerified.map((p) => [p.id, p]));
    const latestClosedNonTitle = [...rounds].reverse().find((r) => r.status === 'CLOSED' && (r.round === 1 || r.round === 2));
    if (latestClosedNonTitle?.round === 2) {
      const list = (latestClosedNonTitle.participantIds || []).map((id) => verifiedById.get(id)).filter(Boolean);
      if (list.length > 0) return { judgeVoteTopParticipants: list, judgeVotePoolLabel: `Ranking Round (${list.length})` };
    }
    if (latestClosedNonTitle?.round === 1) {
      const ids = latestClosedNonTitle.decisionSaved ? latestClosedNonTitle.advancementIds : defaultNextIds;
      const list = (ids || []).map((id) => verifiedById.get(id)).filter(Boolean);
      if (list.length > 0) return { judgeVoteTopParticipants: list, judgeVotePoolLabel: `Selected from Elimination (${list.length})` };
    }
    return { judgeVoteTopParticipants: categoryVerified, judgeVotePoolLabel: `All Verified Participants (${categoryVerified.length})` };
  }, [scope, rounds, categoryVerified, defaultNextIds]);

  const openStartRound = (initial = '') => {
    if (hasTopPerformer && initial !== 'CATEGORY_PRIZES') {
      if (!window.confirm('Top performer has been selected still want to start?')) return;
    }
    setStartInitialChoice(initial);
    setStartOpen(true);
  };

  const isThisScopeOpen = openHeat && (
    scope === 'CATEGORY' ? openHeat.categoryId === division?.categoryId : !openHeat.categoryId
  );

  // Handlers
  const handleStartHeat = async (payload) => {
    const body = {
      ...payload,
      ...(scope === 'CATEGORY' ? { categoryId: division.categoryId, groupId: division.groupId || undefined } : {}),
    };
    return onOpenHeat(body);
  };

  const serializeAward = (a) => ({
    title: a.title,
    registrationId: a.registrationId,
    excludeFromFutureTitles: a.excludeFromFutureTitles,
    categoryId: a.categoryId || null,
    groupId: a.groupId || null,
  });

  const handleSaveScopeTitleAwards = async (items, { merge = false, replaceTitles = [] } = {}) => {
    const catId = scope === 'CATEGORY' ? division.categoryId : null;
    const grpId = scope === 'CATEGORY' ? (division.groupId || null) : null;
    const matchesCurrentScope = (a) => (a.categoryId || null) === catId && (a.groupId || null) === grpId;
    const otherScope = titleAwards.filter((a) => !matchesCurrentScope(a)).map(serializeAward);
    const normalizedItems = items.map((item) => ({
      title: item.title,
      registrationId: item.registrationId,
      excludeFromFutureTitles: Boolean(item.excludeFromFutureTitles),
      categoryId: catId,
      groupId: grpId,
    }));
    const replacedKeys = new Set([
      ...normalizedItems.map((i) => i.title.toLowerCase()),
      ...replaceTitles.map((t) => t.toLowerCase()),
    ]);
    const keptInScope = (merge || replaceTitles.length > 0)
      ? titleAwards.filter((a) => matchesCurrentScope(a) && !replacedKeys.has(a.title.toLowerCase())).map(serializeAward)
      : [];
    return onSaveTitleAwards([...normalizedItems, ...keptInScope, ...otherScope]);
  };

  const handleMoveTitleAward = async (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= scopedAwards.length) return;
    const catId = scope === 'CATEGORY' ? division.categoryId : null;
    const grpId = scope === 'CATEGORY' ? (division.groupId || null) : null;
    const matchesCurrentScope = (a) => (a.categoryId || null) === catId && (a.groupId || null) === grpId;
    const otherScope = titleAwards.filter((a) => !matchesCurrentScope(a)).map(serializeAward);
    const reordered = scopedAwards.map(serializeAward);
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    return onSaveTitleAwards([...reordered, ...otherScope]);
  };

  const handleRemoveTitleAward = async (award) => {
    if (!window.confirm(`Remove title "${award.title}"?`)) return;
    const next = titleAwards
      .filter((a) => !(a.title.toLowerCase() === award.title.toLowerCase() && (a.categoryId || null) === (award.categoryId || null) && (a.groupId || null) === (award.groupId || null)))
      .map(serializeAward);
    return onSaveTitleAwards(next);
  };

  const handleTiebreak = (round, rootHeatId, group, resOrTitle) => {
    const ids = group.registrationIds || [];
    if (!ids.length) return;
    const label = round === 3 ? `title "${resOrTitle.title}"` : `position ${group.position}`;
    if (!window.confirm(`Send ${ids.length} tied trunk(s) back to judges for ${label}?`)) return;
    onOpenHeat({
      round,
      parentHeatId: rootHeatId,
      participantIds: ids,
      ...(round === 1 ? { selectionLimit: 1 } : {}),
      ...(round === 3 && resOrTitle?.title ? { title: resOrTitle.title } : {}),
    });
  };

  const handleCompare = (round, rootHeatId, ids) => {
    if (ids.length < 2) return;
    if (!window.confirm(`Send ${ids.length} selected trunk(s) to judges for a fresh comparison?`)) return;
    onOpenHeat({
      round,
      parentHeatId: rootHeatId,
      participantIds: ids,
      comparison: true,
      ...(round === 1 ? { selectionLimit: 1 } : {}),
    });
  };

  const saveCategoryPrizesAndQualifiers = async (placementIds, qualifierIds) => {
    if (onSaveCategoryPrizes) {
      return onSaveCategoryPrizes(division, placementIds, qualifierIds);
    }
    const ok1 = await onSavePlacements(division, placementIds);
    if (!ok1) return false;
    return onQualify(division, qualifierIds);
  };

  const navTitle = scope === 'CATEGORY'
    ? `${division.categoryName}${division.groupName ? ` · ${division.groupName}` : ''}`
    : 'Finals · Top Performers';
  const navSubtitle = scope === 'CATEGORY'
    ? `${categoryVerified.length} Verified & Ready${category?.unverifiedCount ? ` · ${category.unverifiedCount} waiting check-in` : ''}`
    : `${activeFinalsPool.length} Top Performer(s) selected`;

  return (
    <div className="ios-slide-enter space-y-4">
      <IosNavBar
        backLabel={competition.name}
        onBack={onBack}
        title={navTitle}
        subtitle={navSubtitle}
        right={(
          <div className="flex flex-wrap items-center gap-2">
            {scope === 'CATEGORY' && onReset && (
              <GhostButton
                disabled={busy}
                onClick={() => setResetOpen(true)}
                className="min-h-10 border-red-500/30 text-red-300 hover:border-red-500/60 hover:bg-red-500/10 hover:text-red-200"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset scoring
              </GhostButton>
            )}
            {!canShowStartButton ? null : hasTopPerformer ? (
              <GhostButton
                disabled={busy}
                onClick={() => openStartRound('')}
                className="min-h-10 px-3.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" /> Start Another Round
              </GhostButton>
            ) : (
              <PrimaryButton
                disabled={busy}
                onClick={() => openStartRound('')}
                className="min-h-10 px-4"
              >
                <Play className="h-3.5 w-3.5" /> Start Round {rounds.length + 1}
              </PrimaryButton>
            )}
          </div>
        )}
      />

      <ResetScoringDialog
        isOpen={resetOpen}
        competitionName={competition.name}
        busy={busy}
        onConfirm={() => {
          setResetOpen(false);
          onReset?.({ skipConfirm: true });
        }}
        onCancel={() => setResetOpen(false)}
      />

      {scope === 'CATEGORY' && division && (
        <CategoryRoundButtons
          competition={competition}
          division={division}
          dash={dash}
          busy={busy}
          onGoCheckIn={onGoCheckIn}
          onOpenHeat={onOpenHeat}
          onCloseHeat={onCloseHeat}
          onReopenHeat={onReopenHeat}
          onSaveAdvancements={(body) => onAdvance?.(body.heatId, body.reset ? [] : body.registrationIds, { reset: body.reset })}
        />
      )}

      {needsAdvanceSave && (
        <Banner tone="warn">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Round {latestClosedRound.roundNumber} finished.</strong> Click{' '}
              <strong>{latestClosedRound.round === 1 ? 'Save Who Advances' : 'Save for Next Round'}</strong> below to unlock{' '}
              <strong>Start Round {rounds.length + 1}</strong>.
            </span>
            {scope === 'CATEGORY' && latestClosedRound.round === 2 && !hasTopPerformer && (
              <PrimaryButton onClick={() => openStartRound('CATEGORY_PRIZES')} className="px-3 py-1.5 text-[11px]">
                <Crown className="h-3.5 w-3.5" /> Category Prizes &amp; Top Performer
              </PrimaryButton>
            )}
          </div>
        </Banner>
      )}

      {/* Active Open Heat Banner */}
      {openHeat && (
        <div className={`rounded-2xl border p-4 sm:p-5 ${openHeat.submittedCount >= openHeat.totalJudges && openHeat.totalJudges > 0 ? 'border-emerald-500/50 bg-emerald-500/[0.08]' : 'border-amber-500/50 bg-amber-500/[0.08]'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 text-[10px] font-bold tracking-[0.2em] text-amber-300 uppercase">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" />
                </span>
                Live on judges’ screens {isThisScopeOpen ? '' : '(Different scope open)'}
              </p>
              <h3 className="font-display mt-1 text-xl font-extrabold text-white uppercase">{openHeat.label}</h3>
              <p className="mt-0.5 text-xs text-zinc-300">
                Results appear automatically once all {openHeat.totalJudges} judge(s) submit.
              </p>
            </div>
            <div className="text-right">
              <p className="font-display text-3xl font-extrabold text-white">
                {openHeat.submittedCount}<span className="text-lg text-zinc-400">/{openHeat.totalJudges}</span>
              </p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase">Submitted</p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {judges.map((j, i) => {
              const sub = openHeat.submissions.find((s) => s.judgeId === j.id);
              return (
                <span key={j.id} className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-bold ${sub ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200' : 'border-white/10 bg-black/30 text-zinc-400'}`}>
                  {sub ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                  J{i + 1} · {j.name}
                  {sub && (
                    <button type="button" title="Reopen judge sheet" onClick={() => onUnlockSheet(openHeat.id, j)} className="ml-1 rounded p-0.5 text-emerald-300 hover:bg-white/10">
                      <Unlock className="h-3 w-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>

          <div className="mt-3.5 flex flex-wrap gap-2">
            <GhostButton onClick={() => onCloseHeat(openHeat)} disabled={busy || openHeat.submittedCount === 0}>
              <Eye className="h-3.5 w-3.5" /> Close Early &amp; Show Results ({openHeat.submittedCount}/{openHeat.totalJudges})
            </GhostButton>
            <GhostButton onClick={() => onCancelHeat(openHeat)} disabled={busy} className="border-red-500/30 text-red-300">
              <X className="h-3.5 w-3.5" /> Cancel Form
            </GhostButton>
          </div>
        </div>
      )}

      {/* Warnings / Missing Attendance / Judges */}
      {judges.length === 0 && (
        <Banner tone="warn">No active judges assigned to this competition yet. Add a judge in Judges &amp; Links first.</Banner>
      )}
      {scope === 'CATEGORY' && category?.missingTrunkCount > 0 && (
        <Banner tone="warn">
          {category.missingTrunkCount} verified participant(s) still need a trunk number.{' '}
          <button type="button" onClick={onGoCheckIn} className="font-bold underline">Open Check-in →</button>
        </Banner>
      )}

      {/* Line-up Card (Finals only — category pages use the Participants list popup) */}
      {scope === 'FINALS' && (
      <div className="rounded-2xl border border-white/[0.08] bg-[#1c1c1e] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <div>
              <p className="text-sm font-bold text-white">
                {scope === 'CATEGORY'
                  ? `Verified Attendance (${categoryVerified.length})`
                  : `Competing in Finals (${activeFinalsPool.length})`}
              </p>
              <p className="text-[11px] text-zinc-400">
                {scope === 'CATEGORY'
                  ? 'Only verified participants with trunk numbers compete here.'
                  : 'Top performers from each category (or pick anyone below).'}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {scope === 'CATEGORY' && (
              <GhostButton onClick={onGoCheckIn} className="text-[11px]">
                Edit Attendance
              </GhostButton>
            )}
            <GhostButton onClick={() => setShowLineup((v) => !v)} className="text-[11px]">
              {showLineup ? 'Hide' : scope === 'FINALS' ? 'Edit Picked' : 'View List'}
            </GhostButton>
          </div>
        </div>

        {(scope === 'CATEGORY' ? categoryVerified.length === 0 : activeFinalsPool.length === 0) && (
          <div className="mt-3 rounded-xl border border-dashed border-white/15 bg-[#141416] p-4 text-center text-xs text-zinc-400">
            {scope === 'CATEGORY' ? (
              <>
                <p>No verified participants in <strong>{division.categoryName}</strong> yet.</p>
                <PrimaryButton onClick={onGoCheckIn} className="mt-2.5">
                  Go to Check-in &amp; Mark Attendance →
                </PrimaryButton>
              </>
            ) : (
              <p>No Top Performers selected yet. Tap &ldquo;Edit Picked&rdquo; above or confirm Top Performers inside each category.</p>
            )}
          </div>
        )}

        {showLineup && (
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-3">
            {scope === 'CATEGORY' ? (
              categoryVerified.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#141416] px-2.5 py-1.5 text-xs font-semibold text-white">
                  <TrunkBadge value={p.trunkNumber} size="sm" />
                  {p.participantName}
                </span>
              ))
            ) : (
              allVerifiedTrunked.map((p) => {
                const on = finalsPickedIds.includes(p.id);
                return (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => setFinalsPickedIds((prev) => prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id])}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-bold ${on ? 'border-[#F15A24] bg-[#F15A24]/20 text-white' : 'border-white/10 bg-[#141416] text-zinc-400'}`}
                  >
                    #{p.trunkNumber} {p.participantName} ({p.categoryName})
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
      )}

      {/* Prominent Top Performer & Category Winners Card (ONLY inside this category) */}
      {scope === 'CATEGORY' && (division?.placements?.length > 0 || division?.qualifiers?.length > 0) && (
        <div className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/15 via-[#1c1c1e] to-[#1c1c1e] p-4 shadow-lg">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-3">
              {division.qualifiers?.length > 0 && (
                <div>
                  <p className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.16em] text-emerald-300 uppercase">
                    <Crown className="h-3.5 w-3.5 text-[#F15A24]" /> Selected Top Performer{division.qualifiers.length > 1 ? 's' : ''} · {division.categoryName}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {division.qualifiers.map((q) => (
                      <div key={q.id} className="flex items-center gap-2.5 rounded-xl border border-[#F15A24]/40 bg-[#F15A24]/15 px-3 py-2">
                        <TrunkBadge value={q.trunkNumber} size="md" />
                        <div>
                          <p className="text-sm font-extrabold text-white">{q.participantName}</p>
                          <p className="text-[11px] text-zinc-300">{q.gymName}{q.district ? ` · ${q.district}` : ''}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {division.placements?.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold tracking-[0.14em] text-zinc-400 uppercase">Category Places</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {division.placements.map((p, idx) => (
                      <span key={p.id} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#141416] px-2.5 py-1 text-xs text-white">
                        <strong className="text-[#F15A24]">{ordinal(idx + 1)}</strong> #{p.trunkNumber} {p.participantName}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <GhostButton
              disabled={busy || Boolean(openHeat)}
              onClick={() => openStartRound('CATEGORY_PRIZES')}
            >
              Edit Top Performer / Prizes
            </GhostButton>
          </div>
        </div>
      )}

      {/* Chronological Round Cards (newest on top; previous rounds collapse automatically) */}
      {rounds.length > 0 && (
        <div className="space-y-3">
          {[...rounds].reverse().map((r, idx) => (
            <RoundResultCard
              key={r.heatId}
              roundEntry={r}
              defaultExpanded={idx === 0 && !(scope === 'CATEGORY' && hasTopPerformer && r.round !== 3)}
              judges={judges}
              heats={dash.heats || []}
              openHeat={openHeat}
              busy={busy}
              isCategoryScope={scope === 'CATEGORY'}
              currentQualifierIds={division?.qualifierIds || []}
              scopedAwards={scopedAwards}
              onAdvance={onAdvance}
              onSaveVoteTotals={onSaveVoteTotals}
              onSaveRanking={onSaveRanking}
              onTiebreak={handleTiebreak}
              onCompare={handleCompare}
              onSaveAllTitleAwards={handleSaveScopeTitleAwards}
              onConfirmTopPerformer={scope === 'CATEGORY' ? (ids) => onQualify(division, ids) : undefined}
            />
          ))}
        </div>
      )}

      {/* Championship Scoreboard (ordered top-to-bottom by Admin) */}
      {scopedAwards.length > 0 && (
        <SectionCard
          title={scope === 'CATEGORY' ? `Category Titles Scoreboard (${scopedAwards.length})` : `Championship Scoreboard (${scopedAwards.length})`}
          subtitle="Use ↑ / ↓ to place winners from top to bottom. #1 at the top is the Champion."
          icon={Trophy}
        >
          <div className="space-y-2.5">
            {scopedAwards.map((award, idx) => {
              const isChamp = idx === 0;
              return (
                <div
                  key={`${award.categoryId || 'ALL'}:${award.title}`}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 transition-all ${
                    isChamp
                      ? 'border-[#F15A24]/60 bg-gradient-to-r from-[#F15A24]/20 via-[#1c1c1e] to-[#1c1c1e]'
                      : 'border-white/10 bg-[#141416]'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div
                      className={`flex h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-xl px-2 font-extrabold ${
                        isChamp ? 'bg-[#F15A24] text-white' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {isChamp && <Crown className="h-3.5 w-3.5" />}
                      <span className="text-xs leading-tight">{ordinal(idx + 1)}</span>
                    </div>

                    <TrunkBadge value={award.participant?.trunkNumber} size={isChamp ? 'md' : 'sm'} />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`truncate font-bold text-white ${isChamp ? 'text-base' : 'text-sm'}`}>
                          {award.participant?.participantName || 'Participant'}
                        </p>
                        <span className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isChamp ? 'bg-[#F15A24]/25 text-[#F15A24]' : 'bg-emerald-500/15 text-emerald-300'
                        }`}>
                          {award.title}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-zinc-400">
                        {award.participant?.gymName || '—'}{award.participant?.categoryName ? ` · ${award.participant.categoryName}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busy || Boolean(openHeat) || idx === 0}
                      onClick={() => handleMoveTitleAward(idx, -1)}
                      title="Move up"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#2c2c2e] text-zinc-200 hover:border-[#F15A24] disabled:opacity-30"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || Boolean(openHeat) || idx === scopedAwards.length - 1}
                      onClick={() => handleMoveTitleAward(idx, 1)}
                      title="Move down"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#2c2c2e] text-zinc-200 hover:border-[#F15A24] disabled:opacity-30"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <GhostButton
                      disabled={busy || Boolean(openHeat)}
                      onClick={() => handleRemoveTitleAward(award)}
                      className="h-9 px-2.5 text-[11px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </GhostButton>
                  </div>
                </div>
              );
            })}
          </div>
          {scope === 'FINALS' && onGoResults && (
            <div className="mt-4 flex justify-end">
              <PrimaryButton onClick={onGoResults}>View Final Results &amp; Print →</PrimaryButton>
            </div>
          )}
        </SectionCard>
      )}

      {startOpen && (
        <StartRoundSheet
          roundNumber={rounds.length + 1}
          scope={scope}
          scopeTitle={navTitle}
          initialChoice={startInitialChoice}
          poolParticipants={scope === 'CATEGORY' ? categoryVerified : (activeFinalsPool.length ? activeFinalsPool : allVerifiedTrunked)}
          defaultParticipantIds={defaultNextIds}
          latestRankingRows={latestRankingRows}
          judgeVoteTopParticipants={judgeVoteTopParticipants}
          judgeVotePoolLabel={judgeVotePoolLabel}
          savedPlacementIds={division?.placementIds || []}
          savedQualifierIds={division?.qualifierIds || []}
          scopedAwards={scopedAwards}
          standardTitles={standardTitles}
          judgesCount={judges.length}
          busy={busy}
          actionError={actionError}
          onClose={() => setStartOpen(false)}
          onStartHeat={handleStartHeat}
          onSaveScopeTitleAwards={handleSaveScopeTitleAwards}
          onSaveCategoryPrizesAndQualifiers={scope === 'CATEGORY' ? saveCategoryPrizesAndQualifiers : undefined}
        />
      )}
    </div>
  );
}
