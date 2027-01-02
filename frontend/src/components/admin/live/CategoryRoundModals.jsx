import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Crown,
  ListOrdered,
  Play,
  Plus,
  RotateCcw,
  Square,
  Swords,
  Users,
  Vote,
  X,
} from 'lucide-react';
import {
  AdminButton,
  AdminConfirmDialog,
  AdminEmptyState,
  AdminSearchBar,
  AdminStatusBadge,
} from '../AdminUi.jsx';
import { Z_INDEX } from '../../../constants/zIndex.js';
import { acquireBodyScrollLock } from '../../../lib/bodyScrollLock.js';

const PLACING_PRESETS = [
  'Category Winner',
  'Overall Champion',
  'First Runner-Up',
  'Second Runner-Up',
];

const AWARD_PRESETS = [
  'Best Poser',
  'Most Improved Body Builder',
];

const ROUND_META = {
  1: { key: 'ELIMINATION', title: 'Elimination round', icon: Vote },
  2: { key: 'RANKING', title: 'Ranking', icon: ListOrdered },
  3: { key: 'TITLE', title: 'Title round', icon: Crown },
};

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function roundBadge(heat) {
  if (!heat) return { tone: 'grey', label: 'Not started' };
  if (heat.status === 'OPEN') return { tone: 'amber', label: 'Live' };
  if (heat.status === 'CLOSED') return { tone: 'green', label: 'Closed' };
  return { tone: 'grey', label: 'Not started' };
}

function getLatestRoundHeat(division, round) {
  const matching = (division?.rounds || []).filter((r) => r.round === round);
  if (matching.length === 0) return null;
  return matching.find((r) => r.status === 'OPEN') || matching[matching.length - 1];
}

function getOpenHeatCategoryName(dash, currentCategoryId) {
  const open = dash?.openHeat;
  if (!open) return null;
  if (open.categoryId && open.categoryId === currentCategoryId) return null;
  if (open.categoryId) {
    const cat = (dash?.categories || []).find((c) => c.id === open.categoryId);
    return cat?.name || open.categoryName || 'another category';
  }
  return open.label || 'Finals';
}

function computeEliminationAutoSelection(heat) {
  if (!heat || !heat.liveResults) {
    return {
      autoSelectedSet: new Set(),
      tiedCutoffSet: new Set(),
      tiePosition: null,
      tieLabel: null,
      tieParticipantIds: [],
      tieSelectionLimit: null,
    };
  }
  const rows = (heat.liveResults.rows || []).filter((r) => !r.eliminated);
  const limit = heat.target;
  if (!limit || limit <= 0) {
    return {
      autoSelectedSet: new Set(rows.filter((r) => r.votes > 0).map((r) => r.registrationId)),
      tiedCutoffSet: new Set(),
      tiePosition: null,
      tieLabel: null,
      tieParticipantIds: [],
      tieSelectionLimit: null,
    };
  }
  if (rows.length > limit) {
    const cutVotes = rows[limit - 1]?.votes;
    const nextVotes = rows[limit]?.votes;
    if (cutVotes != null && cutVotes === nextVotes) {
      const clearlyAbove = rows.filter((r) => r.votes > cutVotes);
      const tied = rows.filter((r) => r.votes === cutVotes);
      const tiePosition = clearlyAbove.length + 1;
      const needed = Math.max(1, limit - clearlyAbove.length);
      return {
        autoSelectedSet: new Set(clearlyAbove.map((r) => r.registrationId)),
        tiedCutoffSet: new Set(tied.map((r) => r.registrationId)),
        tiePosition,
        tieLabel: `Tie at ${ordinal(tiePosition)} place`,
        tieParticipantIds: tied.map((r) => r.registrationId),
        tieSelectionLimit: needed,
      };
    }
  }
  return {
    autoSelectedSet: new Set(rows.slice(0, limit).map((r) => r.registrationId)),
    tiedCutoffSet: new Set(),
    tiePosition: null,
    tieLabel: null,
    tieParticipantIds: [],
    tieSelectionLimit: null,
  };
}

function detectTie(heat) {
  if (!heat || !heat.liveResults) return null;
  if (heat.round === 1) {
    const info = computeEliminationAutoSelection(heat);
    if (info.tieLabel) {
      return {
        label: `${info.tieLabel}. Select who advances.`,
        participantIds: info.tieParticipantIds,
        selectionLimit: info.tieSelectionLimit,
        tiedSet: info.tiedCutoffSet,
        tiePosition: info.tiePosition,
        tieBadge: info.tieLabel,
      };
    }
    return { label: null, participantIds: [], selectionLimit: null, tiedSet: new Set(), tiePosition: null, tieBadge: null };
  }

  if (heat.round === 2) {
    const rows = heat.liveResults.rows || [];
    const firstPlace = rows.filter((r) => r.position === 1);
    const tiedSet = new Set(rows.filter((r) => r.isTied).map((r) => r.registrationId));
    if (firstPlace.length > 1) {
      return {
        label: `Tie for 1st place (${firstPlace[0]?.total ?? 0} pts)`,
        participantIds: firstPlace.map((r) => r.registrationId),
        selectionLimit: null,
        tiedSet,
        tiePosition: 1,
        tieBadge: 'Tie',
      };
    }
    return { label: null, participantIds: [], selectionLimit: null, tiedSet, tiePosition: null, tieBadge: null };
  }

  const titleResults = Array.isArray(heat.liveResults) ? heat.liveResults : [];
  const tiedTitle = titleResults.find((t) => t.isTied && (t.tieRegistrationIds || []).length > 1);
  if (tiedTitle) {
    return {
      label: `Tie for "${tiedTitle.title}"`,
      title: tiedTitle.title,
      participantIds: tiedTitle.tieRegistrationIds,
      selectionLimit: null,
      tiedSet: new Set(tiedTitle.tieRegistrationIds),
      tiePosition: 1,
      tieBadge: 'Tie',
    };
  }
  return { label: null, participantIds: [], selectionLimit: null, tiedSet: new Set(), tiePosition: null, tieBadge: null };
}

function SharedPortalModal({ title, subtitle, badge = null, onClose, children, footer = null }) {
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const releaseLock = acquireBodyScrollLock();
    // Focus close button only once when modal mounts so polling never steals input focus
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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`fixed inset-0 ${Z_INDEX.MODAL_OVERLAY} flex items-center justify-center bg-black/75 p-0 backdrop-blur-sm md:p-4`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className={`relative ${Z_INDEX.MODAL} flex h-[100dvh] w-full flex-col overflow-hidden bg-[#171717] text-white shadow-2xl md:h-[88dvh] md:max-h-[900px] md:w-[1160px] md:max-w-[94vw] md:rounded-2xl md:border md:border-white/10`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-5 py-4 md:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
                {title}
              </h3>
              {badge}
            </div>
            {subtitle && (
              <p className="mt-1 truncate text-xs text-zinc-400">{subtitle}</p>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#222222] text-zinc-300 transition-colors hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {children}

        {footer && (
          <div className="shrink-0 border-t border-white/10 bg-[#141414] px-5 py-3 md:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function RoundModal({
  round,
  competition,
  division,
  dash,
  busy,
  onClose,
  onGoCheckIn,
  onOpenHeat,
  onCloseHeat,
  onReopenHeat,
  onCancelHeat,
  onUnlockJudgeSheet,
  onSaveRankingOrder,
  onSaveRanking,
  onResetRanking,
  onSaveAdvancements,
  onUnsavedChange,
}) {
  const meta = ROUND_META[round];
  const elimHistory = useMemo(() => division?.eliminationHistory || [], [division?.eliminationHistory]);
  const nonCancelledElims = useMemo(
    () => (division?.rounds || []).filter((r) => r.round === 1),
    [division?.rounds]
  );
  const latestElimHeat = nonCancelledElims.find((r) => r.status === 'OPEN')
    || nonCancelledElims[nonCancelledElims.length - 1]
    || null;
  const latestClosedElim = [...nonCancelledElims].reverse().find((r) => r.status === 'CLOSED') || null;
  const latestSavedElim = [...nonCancelledElims].reverse().find((r) => r.status === 'CLOSED' && r.decisionSaved) || null;

  const [viewingElimId, setViewingElimId] = useState(() => latestElimHeat?.heatId || null);
  const [creatingNewElim, setCreatingNewElim] = useState(false);

  const selectedElimHeat = round === 1
    ? (creatingNewElim ? null : (elimHistory.find((h) => h.heatId === viewingElimId) || latestElimHeat))
    : latestElimHeat;
  const elimHeat = latestElimHeat;
  const rankHeat = getLatestRoundHeat(division, 2);
  const titleHeat = getLatestRoundHeat(division, 3);
  const currentHeat = round === 1 ? selectedElimHeat : round === 2 ? rankHeat : titleHeat;
  const isCancelledElim = currentHeat?.status === 'CANCELLED';
  const badgeInfo = isCancelledElim
    ? { tone: 'grey', label: 'Cancelled' }
    : roundBadge(currentHeat);
  const judges = useMemo(() => dash?.judges || [], [dash?.judges]);
  const submittedJudgeSet = useMemo(
    () => new Set(currentHeat?.submittedJudgeIds || []),
    [currentHeat?.submittedJudgeIds]
  );

  const verifiedWithTrunk = useMemo(
    () => (division?.participants || []).filter((p) => p.isVerified && p.trunkNumber != null),
    [division?.participants]
  );

  const latestSavedCount = useMemo(() => {
    if (!latestSavedElim) return 0;
    const savedSet = new Set(latestSavedElim.advancementIds || []);
    return verifiedWithTrunk.filter((p) => savedSet.has(p.id)).length;
  }, [latestSavedElim, verifiedWithTrunk]);

  const [participantSource, setParticipantSource] = useState(() => (
    latestSavedElim && latestSavedCount > 1 ? 'LATEST_SAVED' : 'ALL'
  ));

  const latestClosedRanking = useMemo(() => {
    const closedRankings = (division?.rounds || []).filter((r) => r.round === 2 && r.status === 'CLOSED');
    return closedRankings[closedRankings.length - 1] || null;
  }, [division?.rounds]);

  const rankedPool = useMemo(() => {
    if (!latestClosedRanking) return [];
    const byId = new Map(verifiedWithTrunk.map((p) => [p.id, p]));
    return (latestClosedRanking.liveResults?.rows || [])
      .map((r) => byId.get(r.registrationId))
      .filter(Boolean);
  }, [latestClosedRanking, verifiedWithTrunk]);

  const [finalistCount, setFinalistCount] = useState(() => (
    rankedPool.length > 0 ? String(rankedPool.length) : ''
  ));
  const finalistInitRef = useRef(rankedPool.length > 0);

  useEffect(() => {
    // Initialize once when rankedPool arrives; never overwrite when user clears the input to type
    if (round === 3 && rankedPool.length > 0 && !finalistInitRef.current) {
      finalistInitRef.current = true;
      setFinalistCount(String(rankedPool.length));
    }
  }, [round, rankedPool.length]);

  const parsedFinalists = Number(finalistCount);
  const finalistsValid =
    round !== 3
    || rankedPool.length === 0
    || finalistCount.trim() === ''
    || (Number.isInteger(parsedFinalists) && parsedFinalists >= 1 && parsedFinalists <= rankedPool.length);

  const nextRoundParticipants = useMemo(() => {
    if (round === 3 && rankedPool.length > 0) {
      if (finalistCount.trim() !== '' && finalistsValid) {
        return rankedPool.slice(0, parsedFinalists);
      }
      return rankedPool;
    }
    if (latestSavedElim) {
      const savedSet = new Set(latestSavedElim.advancementIds || []);
      return verifiedWithTrunk.filter((p) => savedSet.has(p.id));
    }
    return verifiedWithTrunk;
  }, [round, verifiedWithTrunk, latestSavedElim, rankedPool, finalistCount, finalistsValid, parsedFinalists]);

  const sourceLabel = useMemo(() => {
    const fmt = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');
    if (round === 3 && rankedPool.length > 0) {
      return `Participants (${nextRoundParticipants.length}): from Ranking${latestClosedRanking?.closedAt ? `, closed ${fmt(latestClosedRanking.closedAt)}` : ''}`;
    }
    if (latestSavedElim) {
      return `Participants (${nextRoundParticipants.length}): from Elimination ${latestSavedElim.eliminationNumber}${latestSavedElim.savedAt ? `, saved ${fmt(latestSavedElim.savedAt)}` : ''}`;
    }
    return `Participants (${nextRoundParticipants.length}): all verified participants`;
  }, [round, rankedPool.length, nextRoundParticipants.length, latestClosedRanking, latestSavedElim]);

  const maxSelect = round === 1 ? nextRoundParticipants.length : verifiedWithTrunk.length;
  const computeDefaultPick = (count, prevTarget = null) => {
    if (count < 1) return '';
    if (prevTarget && Number.isInteger(prevTarget) && prevTarget >= 1 && prevTarget < count) {
      return String(prevTarget);
    }
    return String(Math.max(1, Math.min(6, count - 1 || 1)));
  };
  const defaultLimit = computeDefaultPick(maxSelect, latestSavedElim?.target ?? null);
  const [selectionLimit, setSelectionLimit] = useState(defaultLimit);
  const [pickTouched, setPickTouched] = useState(false);
  const [draftIds, setDraftIds] = useState(null);
  const [isDirty, setIsDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [preSelectedIds, setPreSelectedIds] = useState(() => new Set());
  const [preManualChanged, setPreManualChanged] = useState(false);
  const [selectedTitles, setSelectedTitles] = useState(['Category Winner']);
  const [customTitleInput, setCustomTitleInput] = useState('');
  const [customIsPlacing, setCustomIsPlacing] = useState(false);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [activeTitleTab, setActiveTitleTab] = useState(0);
  const [confirmState, setConfirmState] = useState(null);
  const [savingSelection, setSavingSelection] = useState(false);
  const [tbSetupOpen, setTbSetupOpen] = useState(false);
  const [tbSelectedIds, setTbSelectedIds] = useState(() => new Set());
  const [tbPicks, setTbPicks] = useState('');
  const [tbPicksEdited, setTbPicksEdited] = useState(false);
  const [tbError, setTbError] = useState('');
  const [dismissedApplyTbIds, setDismissedApplyTbIds] = useState(() => new Set());
  const [decideTieIds, setDecideTieIds] = useState(null);
  const [decideReason, setDecideReason] = useState('');
  const [decideError, setDecideError] = useState('');
  const [r2TbSetupOpen, setR2TbSetupOpen] = useState(false);
  const [r2TbSelectedIds, setR2TbSelectedIds] = useState(() => new Set());
  const [r2TbError, setR2TbError] = useState('');

  const togglePresetTitle = (title) => {
    setSelectedTitles((prev) =>
      prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]
    );
  };

  const addCustomTitle = () => {
    const clean = customTitleInput.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    setSelectedTitles((prev) => (prev.some((t) => t.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]));
    setCustomTitleInput('');
    setCustomIsPlacing(false);
    setShowCustomInput(false);
  };

  const moveTitle = (idx, dir) => {
    setSelectedTitles((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  // Reset local draft when switching viewed elimination heat
  useEffect(() => {
    setDraftIds(null);
    setIsDirty(false);
  }, [currentHeat?.heatId]);

  useEffect(() => {
    if (round !== 1 || !onUnsavedChange) return undefined;
    onUnsavedChange(isDirty && currentHeat?.heatId ? currentHeat.heatId : null);
    return () => {
      onUnsavedChange(null);
    };
  }, [round, isDirty, currentHeat?.heatId, onUnsavedChange]);

  const otherOpenCat = getOpenHeatCategoryName(dash, division.categoryId);
  const isThisRoundLive = currentHeat?.status === 'OPEN';
  const isThisRoundClosed = currentHeat?.status === 'CLOSED';
  const isOtherHeatOpen = Boolean(dash?.openHeat) && !isThisRoundLive;

  const parsedLimit = Number(selectionLimit);
  const limitValid =
    round !== 1
    || (maxSelect >= 1
      && selectionLimit.trim() !== ''
      && Number.isInteger(parsedLimit)
      && parsedLimit >= 1
      && parsedLimit <= maxSelect);

  const pickEqualsAll = round === 1 && !currentHeat && limitValid && maxSelect > 0 && parsedLimit === maxSelect;

  const pickError =
    round === 1 && !currentHeat && maxSelect >= 1 && !limitValid && pickTouched
      ? `Enter a whole number between 1 and ${maxSelect}.`
      : '';

  let startDisabledReason = '';
  if (isOtherHeatOpen && otherOpenCat) {
    startDisabledReason = `Close the round in ${otherOpenCat} first.`;
  } else if (isOtherHeatOpen && dash?.openHeat) {
    startDisabledReason = `Close "${dash.openHeat.label || 'the open round'}" first.`;
  } else if (round === 1 && maxSelect === 0) {
    startDisabledReason = 'No verified participants with trunk numbers.';
  } else if (round === 1 && !limitValid) {
    startDisabledReason = `Enter a whole number between 1 and ${maxSelect}.`;
  } else if (round === 3 && selectedTitles.length === 0) {
    startDisabledReason = 'Select at least 1 title before starting.';
  }

  let reopenDisabledReason = '';
  if (isThisRoundClosed && isOtherHeatOpen && otherOpenCat) {
    reopenDisabledReason = `Close the round in ${otherOpenCat} first.`;
  }

  const submitted = currentHeat?.judgesSubmitted ?? 0;
  const totalJudges = currentHeat?.totalJudges ?? judges.length;
  const hasVotes = Boolean(currentHeat && !isCancelledElim && submitted > 0);
  const targetN = currentHeat?.target ?? (limitValid ? parsedLimit : Math.max(1, Math.min(6, maxSelect)));

  const tieInfo = useMemo(() => (hasVotes ? detectTie(currentHeat) : null), [hasVotes, currentHeat]);
  const elimAuto = useMemo(
    () => (round === 1 && hasVotes ? computeEliminationAutoSelection(currentHeat) : null),
    [round, hasVotes, currentHeat]
  );

  const isManualSelection = round === 1 && (currentHeat ? (Boolean(currentHeat.decisionSaved) || isDirty) : preManualChanged);
  const activeSelectedSet = useMemo(() => {
    if (round !== 1) return new Set();
    if (!currentHeat) return preSelectedIds;
    if (draftIds !== null) return new Set(draftIds);
    if (currentHeat.decisionSaved) return new Set(currentHeat.advancementIds || []);
    if (!hasVotes) return new Set();
    return elimAuto?.autoSelectedSet || new Set();
  }, [round, currentHeat, draftIds, hasVotes, preSelectedIds, elimAuto]);

  const titleResults = Array.isArray(currentHeat?.liveResults) ? currentHeat.liveResults : [];
  const selectedTitleResult = titleResults[activeTitleTab] || titleResults[0] || null;

  const rows = useMemo(() => {
    if (!currentHeat) {
      return nextRoundParticipants.map((p) => ({
        registrationId: p.id,
        position: null,
        participant: p,
        score: null,
        votedByJudgeIds: [],
        isTied: false,
        tieBadge: null,
        advances: round === 1 && preSelectedIds.has(p.id),
      }));
    }
  if (round === 1) {
    // Only show Tie badge when tied athletes CROSS the cut-off (not all above or all below)
    return {
      returnRows: (currentHeat.liveResults?.rows || []).map((r) => ({
        registrationId: r.registrationId,
        position: hasVotes ? r.position : null,
        participant: r.participant,
        score: hasVotes ? r.votes : null,
        votedByJudgeIds: r.votedByJudgeIds || [],
        isTied: hasVotes ? Boolean(elimAuto?.tiedCutoffSet?.has(r.registrationId)) : false,
        tieBadge: hasVotes && elimAuto?.tiedCutoffSet?.has(r.registrationId) ? 'Tie' : null,
        advances: activeSelectedSet.has(r.registrationId),
        eliminated: hasVotes ? r.eliminated : false,
      })),
    }.returnRows;
  }
    if (round === 2) {
      return (currentHeat.liveResults?.rows || []).map((r) => ({
        registrationId: r.registrationId,
        position: r.position,
        participant: r.participant,
        score: r.total,
        votedByJudgeIds: [],
        isTied: Boolean(tieInfo?.tiedSet?.has(r.registrationId)),
        tieBadge: tieInfo?.tiedSet?.has(r.registrationId) ? 'Tie' : null,
        advances: false,
      }));
    }
    const list = selectedTitleResult?.votes || [];
    const topVotes = list[0]?.votes || 0;
    const isTied = Boolean(selectedTitleResult?.isTied);
    return list.map((r, idx) => ({
      registrationId: r.registrationId,
      position: idx + 1,
      participant: r.participant,
      score: r.votes,
      votedByJudgeIds: r.votedByJudgeIds || [],
      isTied: isTied && r.votes === topVotes && topVotes > 0,
      tieBadge: isTied && r.votes === topVotes && topVotes > 0 ? 'Tie' : null,
      advances: !isTied && selectedTitleResult?.winnerId === r.registrationId,
    }));
  }, [currentHeat, round, nextRoundParticipants, preSelectedIds, activeSelectedSet, tieInfo, selectedTitleResult]);

  const selectedCount = activeSelectedSet.size;
  const countMismatch = round === 1 && targetN > 0 && selectedCount !== targetN && (hasVotes || isManualSelection);

  const toggleParticipant = (registrationId) => {
    if (round !== 1 || savingSelection || isCancelledElim) return;
    if (!currentHeat) {
      setPreSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(registrationId)) next.delete(registrationId);
        else next.add(registrationId);
        return next;
      });
      setPreManualChanged(true);
      return;
    }
    const next = new Set(activeSelectedSet);
    if (next.has(registrationId)) next.delete(registrationId);
    else next.add(registrationId);
    setDraftIds([...next]);
    setIsDirty(true);
  };

  const performSaveResults = async () => {
    if (!currentHeat || !isThisRoundClosed || savingSelection) return;
    setSavingSelection(true);
    try {
      const ok = await onSaveAdvancements?.({
        heatId: currentHeat.heatId,
        registrationIds: [...activeSelectedSet],
      });
      if (ok !== false) {
        setDraftIds(null);
        setIsDirty(false);
      }
    } finally {
      setSavingSelection(false);
    }
  };

  const formatTrunkList = (ids) => {
    const byId = new Map((currentHeat?.liveResults?.rows || []).map((r) => [r.registrationId, r.participant?.trunkNumber]));
    const trunks = ids.map((id) => (byId.get(id) != null ? `#${byId.get(id)}` : null)).filter(Boolean);
    if (trunks.length <= 1) return trunks[0] || '';
    if (trunks.length === 2) return `${trunks[0]} and ${trunks[1]}`;
    return `${trunks.slice(0, -1).join(', ')} and ${trunks[trunks.length - 1]}`;
  };

  const tiedCutoffIds = useMemo(
    () => (round === 1 && elimAuto?.tiedCutoffSet ? [...elimAuto.tiedCutoffSet] : []),
    [round, elimAuto]
  );
  const tiedCutoffTrunks = formatTrunkList(tiedCutoffIds);
  const tiedSelectedCount = tiedCutoffIds.filter((id) => activeSelectedSet.has(id)).length;
  const hasUnresolvedCutoffTie = Boolean(
    round === 1
    && hasVotes
    && tiedCutoffIds.length > 0
    && selectedCount < targetN
    && tiedSelectedCount < tiedCutoffIds.length
  );

  const tickAllTied = () => {
    if (round !== 1 || tiedCutoffIds.length === 0) return;
    const next = new Set(activeSelectedSet);
    tiedCutoffIds.forEach((id) => next.add(id));
    setDraftIds([...next]);
    setIsDirty(true);
  };

  const handleSaveClick = () => {
    if (!currentHeat || !isThisRoundClosed) return;
    if (hasUnresolvedCutoffTie) {
      setConfirmState({ type: 'SAVE_UNRESOLVED_TIE' });
      return;
    }
    if (targetN > 0 && selectedCount !== targetN) {
      setConfirmState({ type: 'SAVE_MISMATCH' });
      return;
    }
    performSaveResults();
  };

  const executePendingAction = (action) => {
    if (!action) return;
    if (action.type === 'NEW_ELIM') {
      const prevTarget = currentHeat?.target ?? latestSavedElim?.target ?? null;
      const nextCount = latestSavedElim ? latestSavedCount : verifiedWithTrunk.length;
      setSelectionLimit(computeDefaultPick(nextCount, prevTarget));
      setPickTouched(false);
      setParticipantSource(latestSavedElim && latestSavedCount > 0 ? 'LATEST_SAVED' : 'ALL');
      setCreatingNewElim(true);
    } else if (action.type === 'REOPEN') {
      setConfirmState({ type: 'REOPEN' });
    } else if (action.type === 'SWITCH_ELIM') {
      setCreatingNewElim(false);
      setViewingElimId(action.heatId);
    } else if (action.type === 'CLOSE') {
      onClose?.();
    }
  };

  const guardUnsaved = (action) => {
    if (round === 1 && isDirty) {
      setPendingAction(action);
      return;
    }
    executePendingAction(action);
  };

  const requestClose = () => guardUnsaved({ type: 'CLOSE' });

  const resetToAuto = async () => {
    if (round !== 1 || savingSelection) return;
    if (!currentHeat) {
      setPreSelectedIds(new Set());
      setPreManualChanged(false);
      return;
    }
    setDraftIds(null);
    setIsDirty(false);
    if (currentHeat.decisionSaved) {
      setSavingSelection(true);
      try {
        await onSaveAdvancements?.({
          heatId: currentHeat.heatId,
          reset: true,
        });
      } finally {
        setSavingSelection(false);
      }
    }
  };

  const handleStartConfirmed = async () => {
    setConfirmState(null);
    const body = {
      round,
      categoryId: division.categoryId,
      ...(division.groupId ? { groupId: division.groupId } : {}),
    };
    if (round === 1) {
      body.selectionLimit = parsedLimit;
      body.participantSource = participantSource;
    }
    if (round === 3) {
      body.titles = selectedTitles.length > 0 ? selectedTitles : ['Category Winner'];
      if (rankedPool.length > 0 && finalistCount.trim() !== '' && finalistsValid) {
        body.finalistCount = parsedFinalists;
      }
    }
    await onOpenHeat(body);
    setCreatingNewElim(false);
  };

  const handleCloseConfirmed = async () => {
    setConfirmState(null);
    if (currentHeat?.heatId) await onCloseHeat(currentHeat, { skipConfirm: true });
  };

  const handleReopenConfirmed = async () => {
    setConfirmState(null);
    if (currentHeat?.heatId) await onReopenHeat(currentHeat.heatId);
  };

  const handleTieBreakConfirmed = async () => {
    setConfirmState(null);
    const body = {
      round,
      parentHeatId: currentHeat.heatId,
      participantIds: tieInfo.participantIds,
      ...(round === 1 && tieInfo.selectionLimit ? { selectionLimit: tieInfo.selectionLimit } : {}),
      ...(round === 3 && tieInfo.title ? { title: tieInfo.title } : {}),
    };
    await onOpenHeat(body);
  };

  // Cut-off tie info (from backend computeRound1Results -> cutoffTie, or fallback computeEliminationAutoSelection)
  const cutoffTie = round === 1 ? (currentHeat?.liveResults?.cutoffTie || null) : null;
  const clearlyInSet = useMemo(() => new Set(cutoffTie?.clearlyInIds || []), [cutoffTie?.clearlyInIds]);
  const liveChildTb = useMemo(
    () => (currentHeat?.tiebreaks || []).find((tb) => tb.status === 'OPEN') || null,
    [currentHeat?.tiebreaks]
  );
  const latestClosedTb = useMemo(() => {
    const closed = (currentHeat?.tiebreaks || []).filter((tb) => tb.status === 'CLOSED' && (tb.winnerIds || []).length > 0);
    return closed[closed.length - 1] || null;
  }, [currentHeat?.tiebreaks]);

  const computeOpenPlaces = useCallback((selectedSet) => {
    if (!targetN) return 0;
    const keptClearlyIn = [...clearlyInSet].filter((id) => !selectedSet.has(id)).length;
    return Math.max(0, targetN - keptClearlyIn);
  }, [clearlyInSet, targetN]);

  const openTbSetup = () => {
    const initialIds = new Set(cutoffTie?.tiedIds || tiedCutoffIds);
    const open = computeOpenPlaces(initialIds);
    const maxAllowed = Math.max(1, initialIds.size - 1);
    const defaultPick = Math.max(1, Math.min(open || 1, maxAllowed));
    setTbSelectedIds(initialIds);
    setTbPicks(String(defaultPick));
    setTbPicksEdited(false);
    setTbError('');
    setTbSetupOpen(true);
  };

  const toggleTbAthlete = (id) => {
    setTbSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (!tbPicksEdited) {
        const open = computeOpenPlaces(next);
        const maxAllowed = Math.max(1, next.size - 1);
        setTbPicks(next.size >= 2 ? String(Math.max(1, Math.min(open || 1, maxAllowed))) : '');
      }
      return next;
    });
    setTbError('');
  };

  const tbOpenPlaces = computeOpenPlaces(tbSelectedIds);
  const submitTbSetup = async () => {
    const ids = [...tbSelectedIds];
    if (ids.length < 2) {
      setTbError('Select at least 2 athletes for the tie-break.');
      return;
    }
    const parsed = Number(tbPicks);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed >= ids.length) {
      setTbError(`Picks per judge must be between 1 and ${ids.length - 1}.`);
      return;
    }
    setTbError('');
    const ok = await onOpenHeat({
      round: 1,
      parentHeatId: currentHeat.heatId,
      participantIds: ids,
      selectionLimit: parsed,
    });
    if (ok) {
      setTbSetupOpen(false);
    }
  };

  const applyLatestTieBreakToAdvances = () => {
    if (!latestClosedTb) return;
    const baseClearlyIn = new Set(cutoffTie?.clearlyInIds || []);
    (latestClosedTb.winnerIds || []).forEach((id) => baseClearlyIn.add(id));
    setDraftIds(baseClearlyIn);
    setIsDirty(true);
    setDismissedApplyTbIds((prev) => new Set([...prev, latestClosedTb.id]));
  };

  const showApplyPrompt = Boolean(
    round === 1
    && isThisRoundClosed
    && isDirty
    && latestClosedTb
    && !dismissedApplyTbIds.has(latestClosedTb.id)
  );

  const closeWarning = submitted < totalJudges
    ? `${submitted} of ${totalJudges} judges submitted. Close anyway? Results will be locked.`
    : `All ${totalJudges} judges submitted. Close this round and lock the results?`;

  const modalTitle = round === 1 && currentHeat?.eliminationNumber
    ? `Elimination ${currentHeat.eliminationNumber}`
    : meta.title;
  const savedTimeLabel = currentHeat?.savedAt
    ? new Date(currentHeat.savedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : '';
  const handleSaveRanking = async () => {
    if (!currentHeat?.heatId || !onSaveRanking) return;
    await onSaveRanking(currentHeat.heatId);
  };

  const openDecideTie = () => {
    // Full admin control: open Edit order with all athletes in their current order
    setDecideTieIds((currentHeat?.liveResults?.rows || []).map((r) => r.registrationId));
    setDecideReason('');
    setDecideError('');
  };

  const openR2TbSetup = (preselectedIds = []) => {
    setR2TbSelectedIds(new Set(preselectedIds));
    setR2TbError('');
    setR2TbSetupOpen(true);
  };

  const toggleR2TbAthlete = (id) => {
    setR2TbSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setR2TbError('');
  };

  const submitR2Tiebreak = async () => {
    const ids = [...r2TbSelectedIds];
    if (ids.length < 2) {
      setR2TbError('Select at least 2 athletes for the tie-break.');
      return;
    }
    setR2TbError('');
    const ok = await onOpenHeat({
      round: 2,
      parentHeatId: currentHeat.heatId,
      participantIds: ids,
    });
    if (ok) {
      setR2TbSetupOpen(false);
    }
  };

  const moveDecideRow = (idx, dir) => {
    setDecideTieIds((prev) => {
      if (!prev) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const submitDecideOrder = async () => {
    if (!decideTieIds || !currentHeat?.heatId || !onSaveRankingOrder) return;
    if (!decideReason.trim()) {
      setDecideError('Enter a short reason for deciding the order.');
      return;
    }
    const fullOrder = [...decideTieIds];
    setDecideError('');
    const ok = await onSaveRankingOrder(currentHeat.heatId, fullOrder, decideReason.trim());
    if (ok) {
      setDecideTieIds(null);
      setDecideReason('');
    }
  };

  const hasUnsavedLatestElim = Boolean(
    (round === 2 || round === 3)
    && latestClosedElim
    && !latestClosedElim.decisionSaved
  );
  const hasUnsavedLatestRanking = Boolean(
    round === 3
    && latestClosedRanking
    && !latestClosedRanking.rankingSaved
  );
  const startConfirmMessage = hasUnsavedLatestRanking
    ? `Ranking is closed but not saved. The Title round will use ${latestSavedElim ? `Elimination ${latestSavedElim.eliminationNumber}` : 'all verified participants'}. Continue?`
    : hasUnsavedLatestElim
    ? latestSavedElim
      ? `Elimination ${latestClosedElim.eliminationNumber} is closed but not saved. ${meta.title} will use Elimination ${latestSavedElim.eliminationNumber}'s advancing list (${latestSavedCount} athletes). Continue?`
      : `Elimination ${latestClosedElim.eliminationNumber} is closed but not saved. ${meta.title} will use all verified participants (${verifiedWithTrunk.length} athletes). Continue?`
    : round === 1
      ? `Open Elimination ${elimHistory.length + 1} for ${division.categoryName}. Each judge must select exactly ${parsedLimit} participant(s).`
      : `This opens the ${meta.title.toLowerCase()} on all judges' private scoring screens for ${division.categoryName}.`;

  return (
    <>
      <SharedPortalModal
        title={modalTitle}
        subtitle={`${competition.name} · ${division.categoryName}${division.groupName ? ` (${division.groupName})` : ''}`}
        badge={<AdminStatusBadge tone={badgeInfo.tone}>{badgeInfo.label}</AdminStatusBadge>}
        onClose={requestClose}
        footer={(
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
            <span>
              Judges submitted: <strong className="text-white">{submitted} / {totalJudges}</strong>
            </span>
            {round === 1 && currentHeat && !isCancelledElim && (
              <span className="inline-flex flex-wrap items-center gap-3">
                {isDirty ? (
                  <span className="font-semibold text-amber-300">Unsaved changes</span>
                ) : currentHeat.decisionSaved ? (
                  <span className="font-medium text-emerald-400">
                    Saved{savedTimeLabel ? ` · ${savedTimeLabel}` : ''}
                  </span>
                ) : null}
                {(hasVotes || currentHeat.decisionSaved || isDirty) && (
                  <span className={selectedCount < targetN ? 'font-semibold text-amber-300' : 'text-zinc-200'}>
                    {selectedCount} {selectedCount === 1 ? 'advances' : 'advance'} to the next round
                  </span>
                )}
                {(hasVotes || isManualSelection) && (
                  <span className={countMismatch ? 'font-semibold text-amber-300' : 'text-zinc-200'}>
                    {selectedCount} of {targetN || '—'} selected
                  </span>
                )}
                {isManualSelection && (
                  <button
                    type="button"
                    disabled={savingSelection || busy}
                    onClick={resetToAuto}
                    className="font-semibold text-[#fb784b] underline-offset-2 hover:underline disabled:opacity-50"
                  >
                    Reset to top {targetN} by votes
                  </button>
                )}
                {isThisRoundClosed ? (
                  <AdminButton
                    variant="primary"
                    disabled={savingSelection || busy}
                    onClick={handleSaveClick}
                    className="min-h-9 px-3.5 py-1.5"
                  >
                    {savingSelection ? 'Saving…' : 'Save results'}
                  </AdminButton>
                ) : isThisRoundLive ? (
                  <span className="text-zinc-400">Close the round to save results</span>
                ) : null}
              </span>
            )}
            {round === 1 && currentHeat && !hasVotes && !isManualSelection && !isCancelledElim && (
              <span className="text-zinc-400">Waiting for judges&apos; votes</span>
            )}
            {isThisRoundLive && (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="size-1.5 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
                Updating live
              </span>
            )}
          </div>
        )}
      >
        {/* Action bar */}
        <div className="shrink-0 space-y-3 border-b border-white/[0.08] bg-[#141414]/60 px-5 py-3.5 md:px-6">
          {round === 1 && elimHistory.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {elimHistory.map((h) => {
                const isSelected = !creatingNewElim && currentHeat?.heatId === h.heatId;
                const label = h.status === 'CANCELLED'
                  ? `Elimination ${h.eliminationNumber} · Cancelled`
                  : `Elimination ${h.eliminationNumber}`;
                return (
                  <button
                    key={h.heatId}
                    type="button"
                    onClick={() => guardUnsaved({ type: 'SWITCH_ELIM', heatId: h.heatId })}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-[#F15A24] bg-[#F15A24]/15 text-[#fb784b]'
                        : h.status === 'CANCELLED'
                          ? 'border-white/10 bg-white/[0.03] text-zinc-500'
                          : 'border-white/10 bg-[#222222] text-zinc-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              {creatingNewElim && (
                <span className="rounded-full border border-[#F15A24] bg-[#F15A24]/15 px-3 py-1 text-xs font-medium text-[#fb784b]">
                  Elimination {elimHistory.length + 1} (New)
                </span>
              )}
            </div>
          )}

          {round === 1 && !currentHeat && (
            <p className="text-xs font-medium text-zinc-300 tabular-nums">
              {sourceLabel}
            </p>
          )}

          {round === 1 && isThisRoundLive && currentHeat?.decisionSaved && (
            <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200">
              Reopened: save again to update results. Ranking keeps using the last saved list until you save again.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {round === 1 && !currentHeat && (
                <div className="space-y-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-300">
                    <span>Picks per judge</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      required
                      value={selectionLimit}
                      onChange={(e) => setSelectionLimit(e.target.value.replace(/\D+/g, ''))}
                      onFocus={(e) => e.target.select()}
                      onClick={(e) => e.target.select()}
                      onBlur={() => setPickTouched(true)}
                      disabled={maxSelect < 1}
                      aria-invalid={Boolean(pickError)}
                      className={`h-10 w-16 rounded-lg border bg-[#222222] px-2 text-center text-sm font-semibold text-white tabular-nums focus:outline-none disabled:opacity-50 ${
                        pickError ? 'border-red-500/70 focus:border-red-400' : 'border-white/15 focus:border-[#F15A24]'
                      }`}
                    />
                  </label>
                  <p className="text-[11px] text-zinc-400">
                    1–{maxSelect} for {maxSelect} {maxSelect === 1 ? 'athlete' : 'athletes'}
                  </p>
                  {pickEqualsAll && (
                    <p className="text-[11px] font-medium text-amber-300">
                      Every athlete will be picked, so no one is eliminated.
                    </p>
                  )}
                  {pickError && (
                    <p className="text-[11px] font-medium text-red-400">{pickError}</p>
                  )}
                </div>
              )}
              {round === 1 && currentHeat && (
                <div className="space-y-0.5">
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#222222] px-3 py-1.5 text-xs font-medium text-zinc-300 tabular-nums">
                    Picks per judge: <strong className="text-white">{currentHeat.target ?? '—'}</strong>
                  </span>
                  <p className="pl-1 text-[11px] text-zinc-400">How many athletes each judge selects.</p>
                </div>
              )}
              {!currentHeat && round === 3 && (
                <div className="w-full space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-200">Titles for this round</span>
                    {rankedPool.length > 0 && (
                      <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
                        <span>Finalists</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          value={finalistCount}
                          onChange={(e) => setFinalistCount(e.target.value.replace(/\D+/g, ''))}
                          onFocus={(e) => e.target.select()}
                          onClick={(e) => e.target.select()}
                          className="h-9 w-14 rounded-lg border border-white/15 bg-[#222222] px-2 text-center text-sm font-semibold text-white tabular-nums focus:border-[#F15A24] focus:outline-none"
                        />
                      </label>
                    )}
                  </div>

                  {/* Placings group */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-zinc-400">Placings (one athlete holds at most one)</p>
                    <div className="flex flex-wrap gap-2">
                      {PLACING_PRESETS.map((t) => {
                        const on = selectedTitles.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => togglePresetTitle(t)}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                              on
                                ? 'border-[#F15A24] bg-[#F15A24]/15 text-[#fb784b]'
                                : 'border-white/15 bg-[#222222] text-zinc-300 hover:text-white'
                            }`}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Awards group */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-zinc-400">Awards (can overlap with placings and other awards)</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {AWARD_PRESETS.map((t) => {
                        const on = selectedTitles.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => togglePresetTitle(t)}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                              on
                                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                                : 'border-white/15 bg-[#222222] text-zinc-300 hover:text-white'
                            }`}
                          >
                            {t}
                          </button>
                        );
                      })}
                      {!showCustomInput ? (
                        <button
                          type="button"
                          onClick={() => setShowCustomInput(true)}
                          className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/25 px-3 py-1 text-xs font-medium text-zinc-300 hover:border-[#F15A24] hover:text-white"
                        >
                          <Plus className="size-3" aria-hidden="true" /> Custom title
                        </button>
                      ) : (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            maxLength={80}
                            value={customTitleInput}
                            onChange={(e) => setCustomTitleInput(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCustomTitle())}
                            placeholder="e.g. Best Symmetry"
                            className="h-8 w-44 rounded-lg border border-white/15 bg-[#222222] px-2.5 text-xs text-white focus:border-[#F15A24] focus:outline-none"
                            autoFocus
                          />
                          <label className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                            <input
                              type="checkbox"
                              checked={customIsPlacing}
                              onChange={(e) => setCustomIsPlacing(e.target.checked)}
                              className="accent-[#F15A24]"
                            />
                            Placing title
                          </label>
                          <button type="button" onClick={addCustomTitle} className="rounded-lg bg-[#F15A24] px-2.5 py-1 text-xs font-semibold text-white">Add</button>
                          <button type="button" onClick={() => setShowCustomInput(false)} className="text-xs text-zinc-400 hover:text-white">Cancel</button>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Selected order list */}
                  {selectedTitles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] text-zinc-400">Order:</span>
                      {selectedTitles.map((t, idx) => (
                        <span key={t} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d1d1d] px-2 py-1 text-xs text-white">
                          <span>{idx + 1}. {t}</span>
                          <button type="button" disabled={idx === 0} onClick={() => moveTitle(idx, -1)} aria-label={`Move ${t} up`} className="text-zinc-400 hover:text-white disabled:opacity-30">
                            <ArrowUp className="size-3" />
                          </button>
                          <button type="button" disabled={idx === selectedTitles.length - 1} onClick={() => moveTitle(idx, 1)} aria-label={`Move ${t} down`} className="text-zinc-400 hover:text-white disabled:opacity-30">
                            <ArrowDown className="size-3" />
                          </button>
                          <button type="button" onClick={() => togglePresetTitle(t)} aria-label={`Remove ${t}`} className="text-zinc-500 hover:text-red-300">
                            <X className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {nextRoundParticipants.length === 1 && (
                    <p className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200">
                      <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
                      Only 1 athlete. They will win every title automatically.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {round === 1 && creatingNewElim && (
                <AdminButton
                  variant="secondary"
                  onClick={() => setCreatingNewElim(false)}
                >
                  Cancel
                </AdminButton>
              )}
              {round === 1 && currentHeat && isThisRoundClosed && currentHeat.decisionSaved && !isOtherHeatOpen && (
                <AdminButton
                  variant="primary"
                  disabled={busy}
                  onClick={() => guardUnsaved({ type: 'NEW_ELIM' })}
                >
                  <Play className="size-4" aria-hidden="true" />
                  New elimination round
                </AdminButton>
              )}
              {!currentHeat && (
                <AdminButton
                  variant="primary"
                  disabled={busy || Boolean(startDisabledReason)}
                  title={startDisabledReason || `Start ${meta.title}`}
                  onClick={() => setConfirmState({ type: 'START' })}
                >
                  <Play className="size-4" aria-hidden="true" />
                  Start round
                </AdminButton>
              )}

              {isThisRoundLive && (
                <AdminButton
                  variant="danger"
                  disabled={busy || submitted === 0}
                  title={submitted === 0 ? 'Available after the first judge submits' : 'Close and lock results'}
                  onClick={() => setConfirmState({ type: 'CLOSE' })}
                >
                  <Square className="size-3.5 fill-current" aria-hidden="true" />
                  Close round
                </AdminButton>
              )}

              {isThisRoundClosed && (
                <AdminButton
                  variant="secondary"
                  disabled={busy || Boolean(reopenDisabledReason)}
                  title={reopenDisabledReason || 'Reopen this round'}
                  onClick={() => guardUnsaved({ type: 'REOPEN' })}
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  Reopen round
                </AdminButton>
              )}
            </div>
          </div>

          {isThisRoundLive && !hasVotes && (
            <p className="flex items-center gap-2 text-xs text-zinc-300">
              <span className="size-1.5 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
              Waiting for judges&apos; votes
            </p>
          )}
          {!currentHeat && (round === 2 || round === 3 || round === 1) && latestSavedElim && latestSavedCount < (latestSavedElim.target || 0) && (
            <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="size-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              <span>
                Only {latestSavedCount} {latestSavedCount === 1 ? 'athlete' : 'athletes'} advanced from Elimination {latestSavedElim.eliminationNumber}.
              </span>
              {round === 1 && (
                <button
                  type="button"
                  onClick={() => { setCreatingNewElim(false); setViewingElimId(latestSavedElim.heatId); }}
                  className="font-semibold text-[#fb784b] underline hover:text-white"
                >
                  Open Elimination {latestSavedElim.eliminationNumber} to change this.
                </button>
              )}
              {round !== 1 && (
                <span>Open Elimination {latestSavedElim.eliminationNumber} to change this.</span>
              )}
            </p>
          )}
          {!currentHeat && (round === 2 || round === 3) && (
            <p className="text-xs font-medium text-zinc-300 tabular-nums">
              {sourceLabel}
            </p>
          )}
          {!currentHeat && startDisabledReason && (
            <p className="flex items-center gap-2 text-xs text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              {startDisabledReason}
            </p>
          )}
          {isThisRoundClosed && reopenDisabledReason && (
            <p className="text-xs text-zinc-400">{reopenDisabledReason}</p>
          )}
          {countMismatch && (
            <p className="flex items-center gap-2 text-xs text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              {selectedCount} of {targetN} selected. You can still adjust or save this selection.
            </p>
          )}
          {showApplyPrompt && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3.5 py-2.5">
              <span className="text-xs font-medium text-emerald-100">
                Tie-break {latestClosedTb.tiebreakNumber} picked{' '}
                <strong className="tabular-nums">
                  {(latestClosedTb.winnerTrunks || []).map((n) => `#${n}`).join(', ')}
                </strong>
                . Apply to Advances?
              </span>
              <div className="flex items-center gap-2">
                <AdminButton variant="primary" disabled={busy} onClick={applyLatestTieBreakToAdvances} className="min-h-8 px-3 py-1 text-xs">
                  Apply
                </AdminButton>
                <AdminButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setDismissedApplyTbIds((prev) => new Set([...prev, latestClosedTb.id]))}
                  className="min-h-8 px-3 py-1 text-xs"
                >
                  Keep my ticks
                </AdminButton>
              </div>
            </div>
          )}

          {round === 1 && (currentHeat?.tiebreaks || []).length > 0 && (
            <div className="flex flex-wrap gap-2">
              {currentHeat.tiebreaks.map((tb) => {
                const isCancelled = tb.status === 'CANCELLED';
                const isLive = tb.status === 'OPEN';
                const statusWord = isCancelled ? 'cancelled' : isLive ? 'live' : 'closed';
                return (
                  <div
                    key={tb.id}
                    className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                      isLive
                        ? 'border-amber-500/45 bg-amber-500/10 text-amber-100'
                        : isCancelled
                          ? 'border-white/10 bg-white/[0.03] text-zinc-400'
                          : 'border-white/10 bg-[#1f1f1f] text-zinc-200'
                    }`}
                  >
                    <span className="font-semibold tabular-nums">
                      Tie-break {tb.tiebreakNumber}
                      {!isCancelled && ` · ${tb.participantIds?.length || 0} athletes · ${tb.target ?? 1} pick${tb.target === 1 ? '' : 's'}`}
                      {` · ${statusWord}`}
                    </span>
                    {isLive && (
                      <>
                        <span className="text-[11px] text-amber-200/80 tabular-nums">
                          ({tb.submittedCount}/{tb.totalJudges} submitted)
                        </span>
                        {onCancelHeat && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmState({ type: 'CANCEL_TB', heatId: tb.id, label: `Tie-break ${tb.tiebreakNumber}` })}
                            className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium text-red-300 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-40"
                          >
                            Cancel
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tieInfo?.label && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3.5 py-2.5">
              <span className="flex items-center gap-2 text-xs font-semibold text-amber-100">
                <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
                {round === 1 && cutoffTie?.hasTie
                  ? `${cutoffTie.openPlaces} place${cutoffTie.openPlaces === 1 ? '' : 's'} left · ${cutoffTie.tiedIds.length} athletes tied on ${cutoffTie.tiedVotes} vote${cutoffTie.tiedVotes === 1 ? '' : 's'}`
                  : round === 1 && tiedCutoffIds.length > 0
                    ? `${tieInfo.tieBadge}: ${tiedCutoffIds.length ? tiedCutoffTrunks : ''}. Select who advances.`
                    : tieInfo.label}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {round === 1 && tiedCutoffIds.length > 0 && (
                  <AdminButton
                    variant="primary"
                    disabled={busy || savingSelection}
                    onClick={tickAllTied}
                    className="min-h-9 px-3 py-1.5"
                  >
                    Tick all tied
                  </AdminButton>
                )}
                {round === 1 && isThisRoundClosed && cutoffTie?.hasTie && (
                  <AdminButton
                    variant="secondary"
                    disabled={busy || Boolean(liveChildTb) || isOtherHeatOpen}
                    title={liveChildTb || isOtherHeatOpen ? 'Close the currently live form first.' : 'Open tie-break setup'}
                    onClick={openTbSetup}
                    className="min-h-9 px-3 py-1.5"
                  >
                    <Swords className="size-3.5 text-[#F15A24]" aria-hidden="true" />
                    Start tie-break
                  </AdminButton>
                )}
                {round !== 1 && !isThisRoundLive && (
                  <AdminButton
                    variant="secondary"
                    disabled={busy || isOtherHeatOpen}
                    onClick={() => setConfirmState({ type: 'TIEBREAK' })}
                    className="min-h-9 px-3 py-1.5"
                  >
                    <Swords className="size-3.5 text-[#F15A24]" aria-hidden="true" />
                    Start tie-break
                  </AdminButton>
                )}
              </div>
            </div>
          )}
          {round === 3 && titleResults.length > 0 && (
            <div className="space-y-2">
              {titleResults.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {titleResults.map((tr, idx) => (
                    <button
                      key={tr.title}
                      type="button"
                      onClick={() => setActiveTitleTab(idx)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        idx === activeTitleTab
                          ? 'border-[#F15A24] bg-[#F15A24]/15 text-[#fb784b]'
                          : 'border-white/10 bg-[#222222] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {tr.title}
                    </button>
                  ))}
                </div>
              )}
              {selectedTitleResult?.resolvedNote && (
                <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {selectedTitleResult.resolvedNote}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Scrollable matrix table area */}
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
          {rows.length === 0 ? (
            <div className="p-6">
              <AdminEmptyState
                icon={Users}
                title="No verified participants ready"
                description="Mark participants checked in and assign trunk numbers to include them in this round."
                action={onGoCheckIn ? (
                  <AdminButton
                    variant="primary"
                    onClick={() => {
                      onClose();
                      onGoCheckIn();
                    }}
                  >
                    Go to check-in
                  </AdminButton>
                ) : null}
              />
            </div>
          ) : round === 1 ? (
            <table className="w-full min-w-max border-collapse text-left text-sm">
              <thead className="sticky top-0 z-20 border-b border-white/10 bg-[#1a1a1a] text-xs font-medium text-zinc-400">
                <tr>
                  <th
                    className="sticky left-0 z-30 w-[84px] bg-[#1a1a1a] px-3 py-3 text-center"
                    title="Ticked athletes go to the next round"
                  >
                    Advances
                  </th>
                  <th className="sticky left-[84px] z-30 w-[56px] bg-[#1a1a1a] px-3 py-3">#</th>
                  <th className="sticky left-[140px] z-30 w-[88px] bg-[#1a1a1a] px-3 py-3">Trunk no.</th>
                  <th className="sticky left-[228px] z-30 w-[200px] min-w-[160px] border-r border-white/10 bg-[#1a1a1a] px-3 py-3">Name</th>
                  {judges.map((judge) => {
                    const hasSubmitted = currentHeat && submittedJudgeSet.has(judge.id);
                    return (
                      <th key={judge.id} className="w-[120px] min-w-[110px] px-3 py-2.5 text-center">
                        <div className="truncate font-semibold text-zinc-200" title={judge.name}>
                          {judge.name}
                        </div>
                        <div className={`mt-0.5 text-[10px] font-medium ${hasSubmitted ? 'text-emerald-400' : 'text-amber-300'}`}>
                          {hasSubmitted ? 'Submitted' : 'Waiting'}
                        </div>
                      </th>
                    );
                  })}
                  <th className="sticky right-0 z-30 w-[124px] border-l border-white/10 bg-[#1a1a1a] px-3 py-3 text-right">
                    Total votes
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {rows.map((row) => {
                  const judgeVoteSet = new Set(row.votedByJudgeIds || []);
                  const isOutAfterSave = Boolean(currentHeat?.decisionSaved && !isDirty && !row.advances);
                  return (
                    <tr key={row.registrationId} className={`group hover:bg-[#1f1f1f] ${isOutAfterSave ? 'opacity-60' : ''}`}>
                      <td className="sticky left-0 z-10 w-[84px] bg-[#171717] px-3 py-3 text-center group-hover:bg-[#1f1f1f]">
                        <input
                          type="checkbox"
                          checked={Boolean(row.advances)}
                          disabled={savingSelection || busy}
                          onChange={() => toggleParticipant(row.registrationId)}
                          aria-label={`Select ${row.participant?.participantName || 'participant'} to advance`}
                          className="h-4 w-4 cursor-pointer accent-[#F15A24] disabled:cursor-not-allowed disabled:opacity-40"
                        />
                      </td>
                      <td className="sticky left-[84px] z-10 w-[56px] bg-[#171717] px-3 py-3 font-semibold text-white tabular-nums group-hover:bg-[#1f1f1f]">
                        {row.position != null ? row.position : '—'}
                      </td>
                      <td className="sticky left-[140px] z-10 w-[88px] bg-[#171717] px-3 py-3 font-semibold text-[#fb784b] tabular-nums group-hover:bg-[#1f1f1f]">
                        #{row.participant?.trunkNumber ?? '—'}
                      </td>
                      <td
                        className="sticky left-[228px] z-10 w-[200px] min-w-[160px] truncate border-r border-white/10 bg-[#171717] px-3 py-3 font-medium text-white group-hover:bg-[#1f1f1f]"
                        title={row.participant?.participantName}
                      >
                        <span className="inline-flex items-center gap-2">
                          <span className="truncate">{row.participant?.participantName || '—'}</span>
                          {isOutAfterSave && (
                            <AdminStatusBadge tone="grey">Out</AdminStatusBadge>
                          )}
                        </span>
                      </td>
                      {judges.map((judge) => {
                        const hasSubmitted = currentHeat && submittedJudgeSet.has(judge.id);
                        const marked = judgeVoteSet.has(judge.id);
                        return (
                          <td key={judge.id} className="px-3 py-3 text-center tabular-nums">
                            {!hasSubmitted ? (
                              <span className="sr-only">Waiting</span>
                            ) : marked ? (
                              <span className="font-bold text-emerald-400">✓</span>
                            ) : (
                              <span className="text-zinc-500">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="sticky right-0 z-10 w-[124px] border-l border-white/10 bg-[#171717] px-3 py-3 text-right font-semibold text-white tabular-nums group-hover:bg-[#1f1f1f]">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {row.tieBadge && (
                            <AdminStatusBadge tone="amber">{row.tieBadge}</AdminStatusBadge>
                          )}
                          <span>{row.score != null ? row.score : '—'}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : round === 2 ? (
            <div className="space-y-3">
              {currentHeat?.liveResults?.decisionDropped && (
                <div role="alert" className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-100">
                  <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
                  Totals changed: the admin decision was removed. Please review and save again.
                </div>
              )}

              {isThisRoundClosed && (
                <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#1a1a1a] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {currentHeat?.rankingSaved ? (
                      <AdminStatusBadge tone="green">
                        Saved · {currentHeat.rankingSavedAt ? new Date(currentHeat.rankingSavedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}
                      </AdminStatusBadge>
                    ) : (currentHeat?.liveResults?.adminRanked || currentHeat?.liveResults?.hasTiebreakEffect) ? (
                      <AdminStatusBadge tone="amber">Unsaved changes</AdminStatusBadge>
                    ) : (
                      <AdminStatusBadge tone="grey">Not saved yet</AdminStatusBadge>
                    )}
                    {currentHeat?.liveResults?.adminRanked && (
                      <AdminStatusBadge tone="amber">Set by admin</AdminStatusBadge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onSaveRankingOrder && (
                      <AdminButton
                        variant={decideTieIds ? 'primary' : 'secondary'}
                        disabled={busy}
                        onClick={() => (decideTieIds ? setDecideTieIds(null) : openDecideTie())}
                        className="min-h-8 px-2.5 py-1 text-xs"
                      >
                        Edit order
                      </AdminButton>
                    )}
                    {onResetRanking && (currentHeat?.liveResults?.adminRanked || currentHeat?.liveResults?.hasTiebreakEffect) && (
                      <AdminButton
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmState({ type: 'RESET_RANKING' })}
                        className="min-h-8 px-2.5 py-1 text-xs text-red-300 hover:text-red-200"
                      >
                        Reset to totals
                      </AdminButton>
                    )}
                    {onSaveRanking && (
                      <AdminButton
                        variant="primary"
                        disabled={busy}
                        onClick={handleSaveRanking}
                        className="min-h-8 px-3 py-1 text-xs"
                      >
                        Save results
                      </AdminButton>
                    )}
                  </div>
                </div>
              )}

              {(currentHeat?.tiebreaks || []).length > 0 && (
                <div className="mx-4 flex flex-wrap gap-2">
                  {currentHeat.tiebreaks.map((tb) => {
                    const isCancelled = tb.status === 'CANCELLED';
                    const isLive = tb.status === 'OPEN';
                    const statusWord = isCancelled ? 'cancelled' : isLive ? 'live' : 'closed';
                    const trunks = (tb.trunkNumbers || []).map((n) => `#${n}`).join(', ');
                    return (
                      <div
                        key={tb.id}
                        className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                          isLive
                            ? 'border-amber-500/45 bg-amber-500/10 text-amber-100'
                            : isCancelled
                              ? 'border-white/10 bg-white/[0.03] text-zinc-400'
                              : 'border-white/10 bg-[#1f1f1f] text-zinc-200'
                        }`}
                      >
                        <span className="font-semibold tabular-nums">
                          Tie-break {tb.tiebreakNumber}
                          {trunks ? ` · ${trunks}` : ''}
                          {` · ${statusWord}`}
                          {tb.resultSummary ? ` · ${tb.resultSummary}` : ''}
                        </span>
                        {isLive && onCancelHeat && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmState({ type: 'CANCEL_TB', heatId: tb.id, label: `Tie-break ${tb.tiebreakNumber}` })}
                            className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-medium text-red-300 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-40"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {isThisRoundLive && onCancelHeat && (
                <div className="mx-4 mt-3 flex justify-end">
                  <AdminButton
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmState({ type: 'CANCEL_TB', heatId: currentHeat.heatId, label: 'Ranking round' })}
                    className="min-h-8 border border-red-500/30 px-3 py-1 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    Cancel round
                  </AdminButton>
                </div>
              )}

              {decideTieIds && (
                <div className="mx-4 space-y-2 rounded-xl border border-amber-500/45 bg-amber-500/10 p-3.5">
                  <p className="text-xs font-semibold text-amber-100">
                    Edit order (move any athlete to any position). A short reason is required:
                  </p>
                  <div className="space-y-1">
                    {decideTieIds.map((id, idx) => {
                      const r = (currentHeat?.liveResults?.rows || []).find((x) => x.registrationId === id);
                      return (
                        <div key={id} className="flex items-center justify-between gap-2 rounded-lg bg-[#171717] px-3 py-1.5 text-xs">
                          <span className="tabular-nums text-white">
                            <strong className="mr-2 text-[#fb784b]">#{r?.participant?.trunkNumber ?? '—'}</strong>
                            {r?.participant?.participantName || '—'}
                            <span className="ml-2 text-zinc-400">({r?.total ?? 0} pts)</span>
                          </span>
                          <span className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0 || busy}
                              onClick={() => moveDecideRow(idx, -1)}
                              aria-label="Move up"
                              className="rounded border border-white/10 bg-[#222222] p-1 text-zinc-300 hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === decideTieIds.length - 1 || busy}
                              onClick={() => moveDecideRow(idx, 1)}
                              aria-label="Move down"
                              className="rounded border border-white/10 bg-[#222222] p-1 text-zinc-300 hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="size-3.5" />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={decideReason}
                      onChange={(e) => { setDecideReason(e.target.value); setDecideError(''); }}
                      placeholder="Reason (required, e.g. Judges decision)"
                      className="h-9 min-w-[200px] flex-1 rounded-lg border border-white/15 bg-[#121212] px-3 text-xs text-white focus:border-[#F15A24] focus:outline-none"
                    />
                    <AdminButton variant="primary" disabled={busy} onClick={submitDecideOrder} className="min-h-9 px-3 py-1 text-xs">
                      Save order
                    </AdminButton>
                    <AdminButton variant="secondary" disabled={busy} onClick={() => setDecideTieIds(null)} className="min-h-9 px-3 py-1 text-xs">
                      Cancel
                    </AdminButton>
                  </div>
                  {decideError && <p className="text-xs text-red-300">{decideError}</p>}
                </div>
              )}

              <table className="w-full min-w-max border-collapse text-left text-sm">
                <thead className="sticky top-0 z-20 border-b border-white/10 bg-[#1a1a1a] text-xs font-medium text-zinc-400">
                  <tr>
                    <th className="sticky left-0 z-30 w-16 bg-[#1a1a1a] px-4 py-3">#</th>
                    <th className="sticky left-16 z-30 w-24 bg-[#1a1a1a] px-3 py-3">Trunk no.</th>
                    <th className="sticky left-40 z-30 w-48 border-r border-white/10 bg-[#1a1a1a] px-3 py-3">Name</th>
                    {judges.map((judge) => {
                      const hasSubmitted = currentHeat && submittedJudgeSet.has(judge.id);
                      return (
                        <th key={judge.id} className="w-32 px-3 py-2.5 text-center">
                          <div className="truncate font-semibold text-zinc-200" title={judge.name}>{judge.name}</div>
                          <div className={`mt-0.5 text-[10px] font-medium ${hasSubmitted ? 'text-emerald-400' : 'text-amber-300'}`}>
                            {hasSubmitted ? 'Submitted' : 'Waiting'}
                          </div>
                          {isThisRoundLive && hasSubmitted && onUnlockJudgeSheet && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onUnlockJudgeSheet(currentHeat.heatId, judge.id)}
                              className="mt-1 rounded border border-amber-500/40 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/15"
                            >
                              Reopen sheet
                            </button>
                          )}
                        </th>
                      );
                    })}
                    <th className="sticky right-0 z-30 w-28 border-l border-white/10 bg-[#1a1a1a] px-4 py-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {(() => {
                    const r2Rows = currentHeat?.liveResults?.rows || rows;
                    const tieGroups = currentHeat?.liveResults?.tieGroups || [];
                    const groupByStartId = new Map();
                    for (const g of tieGroups) {
                      if (g.registrationIds.length > 1) {
                        groupByStartId.set(g.registrationIds[0], g);
                      }
                    }
                    const tiedIdSet = new Set(tieGroups.flatMap((g) => (g.registrationIds.length > 1 ? g.registrationIds : [])));
                    return r2Rows.map((row) => {
                      const startGroup = currentHeat && submitted > 0 && isThisRoundClosed ? groupByStartId.get(row.registrationId) : null;
                      const inTie = tiedIdSet.has(row.registrationId);
                      return (
                        <Fragment key={row.registrationId}>
                          {startGroup && (
                            <tr className="bg-amber-500/12">
                              <td colSpan={4 + judges.length} className="px-4 py-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="flex items-center gap-2 text-xs font-semibold text-amber-100">
                                    <AdminStatusBadge tone="amber">Tie</AdminStatusBadge>
                                    <span>
                                      Positions {startGroup.position}–{startGroup.position + startGroup.registrationIds.length - 1} · {startGroup.registrationIds.length} athletes tied on {row.total ?? 0} pts
                                    </span>
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <AdminButton
                                      variant="secondary"
                                      disabled={busy || Boolean(liveChildTb) || isOtherHeatOpen}
                                      onClick={() => openR2TbSetup(startGroup.registrationIds)}
                                      className="min-h-7 px-2.5 py-1 text-[11px]"
                                    >
                                      <Swords className="size-3 text-[#F15A24]" aria-hidden="true" />
                                      Tie-break
                                    </AdminButton>
                                    {onSaveRankingOrder && (
                                      <AdminButton
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() => openDecideTie(startGroup.registrationIds)}
                                        className="min-h-7 px-2.5 py-1 text-[11px]"
                                      >
                                        Decide order
                                      </AdminButton>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                          <tr className={`group ${inTie ? 'bg-amber-500/[0.04]' : 'hover:bg-[#1f1f1f]'}`}>
                            <td className="sticky left-0 z-10 bg-[#171717] px-4 py-3 font-semibold text-white tabular-nums">
                              {row.position != null ? row.position : '—'}
                            </td>
                            <td className="sticky left-16 z-10 bg-[#171717] px-3 py-3 font-semibold text-[#fb784b] tabular-nums">
                              #{row.participant?.trunkNumber ?? '—'}
                            </td>
                            <td className="sticky left-40 z-10 truncate border-r border-white/10 bg-[#171717] px-3 py-3 font-medium text-white">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="truncate">{row.participant?.participantName || '—'}</span>
                                {(row.setByAdmin || row.decidedByAdmin) && <AdminStatusBadge tone="amber">Set by admin</AdminStatusBadge>}
                              </span>
                            </td>
                            {judges.map((judge) => {
                              const pts = row.ranksByJudge?.[judge.id];
                              const hasSubmitted = currentHeat && submittedJudgeSet.has(judge.id);
                              return (
                                <td key={judge.id} className="px-3 py-3 text-center tabular-nums text-white">
                                  {!hasSubmitted ? <span className="text-zinc-500">—</span> : pts != null ? pts : '—'}
                                </td>
                              );
                            })}
                            <td className="sticky right-0 z-10 border-l border-white/10 bg-[#171717] px-4 py-3 text-right font-semibold text-white tabular-nums">
                              {submitted > 0 ? (row.total ?? row.score ?? 0) : '—'}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 border-b border-white/10 bg-[#1a1a1a] text-xs font-medium text-zinc-400">
                <tr>
                  <th className="w-20 px-4 py-3">#</th>
                  <th className="w-24 px-4 py-3">Trunk no.</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="w-24 px-4 py-3 text-right">
                    {round === 2 ? 'Score' : 'Votes'}
                  </th>
                  <th className="w-36 px-4 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {rows.map((row) => (
                  <tr key={row.registrationId} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-3 font-semibold text-white tabular-nums">
                      {row.position != null ? row.position : '—'}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#fb784b] tabular-nums">
                      #{row.participant?.trunkNumber ?? '—'}
                    </td>
                    <td className="truncate px-4 py-3 font-medium text-white" title={row.participant?.participantName}>
                      {row.participant?.participantName || '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-white tabular-nums">
                      {row.score != null ? row.score : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {row.tieBadge && (
                          <AdminStatusBadge tone="amber">{row.tieBadge}</AdminStatusBadge>
                        )}
                        {row.advances && (
                          <AdminStatusBadge tone="green">Winner</AdminStatusBadge>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </SharedPortalModal>

      <AdminConfirmDialog
        isOpen={confirmState?.type === 'START'}
        title={`Start ${round === 1 ? `Elimination ${elimHistory.length + 1}` : meta.title}?`}
        message={startConfirmMessage}
        confirmLabel="Start round"
        tone="primary"
        busy={busy}
        onConfirm={handleStartConfirmed}
        onCancel={() => setConfirmState(null)}
      />
      {confirmState?.type === 'SAVE_UNRESOLVED_TIE' && createPortal(
        <div
          role="alertdialog"
          aria-modal="true"
          className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
          onClick={(e) => { if (e.target === e.currentTarget && !savingSelection) setConfirmState(null); }}
        >
          <div className={`relative ${Z_INDEX.NESTED_MODAL} w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#171717] p-6 text-white shadow-2xl`}>
            <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
              Unresolved tie
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-200">
              {tiedCutoffTrunks} {tiedCutoffIds.length === 1 ? 'is' : 'are'} tied at {tieInfo?.tiePosition ? ordinal(tieInfo.tiePosition) : ''} place. Tick who advances before saving.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <AdminButton
                variant="danger"
                disabled={savingSelection}
                onClick={() => { setConfirmState(null); performSaveResults(); }}
              >
                Save anyway
              </AdminButton>
              <AdminButton
                variant="secondary"
                disabled={savingSelection}
                onClick={() => setConfirmState(null)}
              >
                Let me choose
              </AdminButton>
              <AdminButton
                variant="primary"
                disabled={savingSelection}
                onClick={() => { setConfirmState(null); tickAllTied(); }}
              >
                Tick all tied
              </AdminButton>
            </div>
          </div>
        </div>,
        document.body
      )}

      <AdminConfirmDialog
        isOpen={confirmState?.type === 'SAVE_MISMATCH'}
        title="Save selection?"
        message={`${selectedCount} selected, picks per judge is ${targetN}. Save anyway?`}
        confirmLabel="Save results"
        tone="primary"
        busy={savingSelection}
        onConfirm={() => { setConfirmState(null); performSaveResults(); }}
        onCancel={() => setConfirmState(null)}
      />
      {pendingAction && createPortal(
        <div
          role="alertdialog"
          aria-modal="true"
          className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
          onClick={(e) => { if (e.target === e.currentTarget && !savingSelection) setPendingAction(null); }}
        >
          <div className={`relative ${Z_INDEX.NESTED_MODAL} w-full max-w-md rounded-2xl border border-white/10 bg-[#171717] p-6 text-white shadow-2xl`}>
            <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">
              Unsaved changes
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-300">
              You have unsaved changes to who advances. Save before continuing?
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <AdminButton variant="secondary" disabled={savingSelection} onClick={() => setPendingAction(null)}>
                Cancel
              </AdminButton>
              <AdminButton
                variant="danger"
                disabled={savingSelection}
                onClick={() => {
                  const action = pendingAction;
                  setPendingAction(null);
                  setDraftIds(null);
                  setIsDirty(false);
                  executePendingAction(action);
                }}
              >
                Discard changes
              </AdminButton>
              <AdminButton
                variant="primary"
                disabled={savingSelection || !isThisRoundClosed}
                onClick={async () => {
                  const action = pendingAction;
                  setSavingSelection(true);
                  try {
                    const ok = await onSaveAdvancements?.({
                      heatId: currentHeat.heatId,
                      registrationIds: [...activeSelectedSet],
                    });
                    if (ok !== false) {
                      setDraftIds(null);
                      setIsDirty(false);
                      setPendingAction(null);
                      executePendingAction(action);
                    }
                  } finally {
                    setSavingSelection(false);
                  }
                }}
              >
                {savingSelection ? 'Saving…' : 'Save and continue'}
              </AdminButton>
            </div>
          </div>
        </div>,
        document.body
      )}

      <AdminConfirmDialog
        isOpen={confirmState?.type === 'DISCARD'}
        title="Discard changes?"
        message="You have unsaved changes to who advances. Close without saving?"
        confirmLabel="Discard changes"
        tone="danger"
        busy={false}
        onConfirm={() => { setConfirmState(null); setIsDirty(false); setDraftIds(null); onClose?.(); }}
        onCancel={() => setConfirmState(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmState?.type === 'CLOSE'}
        title={`Close ${meta.title}?`}
        message={closeWarning}
        confirmLabel="Close round"
        tone="danger"
        busy={busy}
        onConfirm={handleCloseConfirmed}
        onCancel={() => setConfirmState(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmState?.type === 'REOPEN'}
        title={`Reopen ${meta.title}?`}
        message="Existing judge submissions will be kept. Judges who already submitted stay submitted, and the others can submit. This action is recorded in the audit log."
        confirmLabel="Reopen round"
        tone="primary"
        busy={busy}
        onConfirm={handleReopenConfirmed}
        onCancel={() => setConfirmState(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmState?.type === 'TIEBREAK'}
        title="Start tie-break round?"
        message={`Open a tie-break heat on judges' screens for the ${tieInfo?.participantIds?.length || 0} tied participants.`}
        confirmLabel="Start tie-break"
        tone="primary"
        busy={busy}
        onConfirm={handleTieBreakConfirmed}
        onCancel={() => setConfirmState(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmState?.type === 'RESET_RANKING'}
        title="Reset Ranking to judge totals?"
        message="This removes all manual admin tie decisions for this Ranking round and returns to judge totals. Original judge sheets are kept."
        confirmLabel="Reset to totals"
        tone="danger"
        busy={busy}
        onConfirm={async () => {
          setConfirmState(null);
          if (currentHeat?.heatId && onResetRanking) {
            await onResetRanking(currentHeat.heatId);
            setDecideTieIds(null);
          }
        }}
        onCancel={() => setConfirmState(null)}
      />
      <AdminConfirmDialog
        isOpen={confirmState?.type === 'CANCEL_TB'}
        title={`Cancel ${confirmState?.label || 'tie-break'}?`}
        message="This cancels the live tie-break immediately. Existing round results and Advances checkboxes will not change."
        confirmLabel="Cancel tie-break"
        tone="danger"
        busy={busy}
        onConfirm={async () => {
          const id = confirmState?.heatId;
          setConfirmState(null);
          if (id && onCancelHeat) await onCancelHeat(id);
        }}
        onCancel={() => setConfirmState(null)}
      />
      {r2TbSetupOpen && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ranking tie-break setup"
          className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
          onClick={(e) => { if (e.target === e.currentTarget && !busy) setR2TbSetupOpen(false); }}
        >
          <div className={`relative ${Z_INDEX.NESTED_MODAL} flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#171717] text-white shadow-2xl`}>
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div>
                <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">Ranking tie-break</h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Judges give unique points 1 to N among the selected athletes (highest is best).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setR2TbSetupOpen(false)}
                aria-label="Close ranking tie-break setup"
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-4 [-webkit-overflow-scrolling:touch]">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-300">
                <span>Athletes in tie-break (min 2)</span>
                <span className="tabular-nums text-amber-300">{r2TbSelectedIds.size} selected</span>
              </div>
              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#121212]">
                {(currentHeat?.liveResults?.rows || []).map((r) => {
                  const checked = r2TbSelectedIds.has(r.registrationId);
                  return (
                    <label key={r.registrationId} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs hover:bg-white/[0.04]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleR2TbAthlete(r.registrationId)}
                        className="h-4 w-4 accent-[#F15A24]"
                      />
                      <span className="w-10 font-semibold text-[#fb784b] tabular-nums">#{r.participant?.trunkNumber ?? '—'}</span>
                      <span className="min-w-0 flex-1 truncate text-white">{r.participant?.participantName || '—'}</span>
                      <span className="tabular-nums text-zinc-400">{r.total ?? 0} pts</span>
                    </label>
                  );
                })}
              </div>
              {r2TbError && <p className="text-xs text-red-300">{r2TbError}</p>}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3.5">
              <AdminButton variant="secondary" disabled={busy} onClick={() => setR2TbSetupOpen(false)}>
                Cancel
              </AdminButton>
              <AdminButton variant="primary" disabled={busy || r2TbSelectedIds.size < 2} onClick={submitR2Tiebreak}>
                Start tie-break
              </AdminButton>
            </div>
          </div>
        </div>,
        document.body
      )}
      {tbSetupOpen && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Tie-break setup"
          className={`fixed inset-0 ${Z_INDEX.NESTED_MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}
          onClick={(e) => { if (e.target === e.currentTarget && !busy) setTbSetupOpen(false); }}
        >
          <div className={`relative ${Z_INDEX.NESTED_MODAL} flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#171717] text-white shadow-2xl`}>
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div>
                <h3 className="font-display text-2xl font-bold tracking-wide text-white uppercase">Tie-break setup</h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Selection re-vote only. Advances checkboxes are not changed during setup.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTbSetupOpen(false)}
                aria-label="Close tie-break setup"
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 [-webkit-overflow-scrolling:touch]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-zinc-300">
                  <span>Athletes in tie-break (min 2)</span>
                  <span className="tabular-nums text-amber-300">{tbSelectedIds.size} selected</span>
                </div>
                <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#121212]">
                  {rows.map((r) => {
                    const checked = tbSelectedIds.has(r.registrationId);
                    const isClearlyIn = clearlyInSet.has(r.registrationId);
                    return (
                      <label key={r.registrationId} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs hover:bg-white/[0.04]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTbAthlete(r.registrationId)}
                          className="h-4 w-4 accent-[#F15A24]"
                        />
                        <span className="w-10 font-semibold text-[#fb784b] tabular-nums">#{r.participant?.trunkNumber ?? '—'}</span>
                        <span className="min-w-0 flex-1 truncate text-white">{r.participant?.participantName || '—'}</span>
                        <span className="tabular-nums text-zinc-400">{r.score ?? 0} votes</span>
                        {isClearlyIn && <AdminStatusBadge tone="green">In</AdminStatusBadge>}
                      </label>
                    );
                  })}
                </div>
              </div>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#1f1f1f] px-3.5 py-2.5 text-xs font-medium text-zinc-200">
                <span>Picks per judge</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={tbPicks}
                  onChange={(e) => {
                    setTbPicks(e.target.value.replace(/\D/g, ''));
                    setTbPicksEdited(true);
                    setTbError('');
                  }}
                  onFocus={(e) => e.target.select()}
                  className="h-9 w-16 rounded-lg border border-white/20 bg-[#121212] text-center text-sm font-semibold text-white tabular-nums focus:border-[#F15A24] focus:outline-none"
                />
              </label>
              <p className="text-xs font-medium text-zinc-300 tabular-nums">
                Tie-break · {tbSelectedIds.size} athlete{tbSelectedIds.size === 1 ? '' : 's'} · {tbPicks || '—'} pick{Number(tbPicks) === 1 ? '' : 's'} per judge · {tbOpenPlaces} place{tbOpenPlaces === 1 ? '' : 's'} open
              </p>
              {tbError && <p className="text-xs text-red-300">{tbError}</p>}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3.5">
              <AdminButton variant="secondary" disabled={busy} onClick={() => setTbSetupOpen(false)}>
                Cancel
              </AdminButton>
              <AdminButton variant="primary" disabled={busy || tbSelectedIds.size < 2} onClick={submitTbSetup}>
                Start tie-break
              </AdminButton>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

function ParticipantsListModal({ competition, division, onClose, onGoCheckIn }) {
  const [search, setSearch] = useState('');
  const allParticipants = useMemo(() => division?.participants || [], [division?.participants]);
  const elimHeat = getLatestRoundHeat(division, 1);
  const rankHeat = getLatestRoundHeat(division, 2);
  const titleHeat = getLatestRoundHeat(division, 3);
  const activeHeat = [titleHeat, rankHeat, elimHeat].find((h) => h && h.status !== 'CANCELLED') || null;
  const activeSet = useMemo(() => new Set(activeHeat?.participantIds || []), [activeHeat?.participantIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allParticipants;
    return allParticipants.filter((p) =>
      String(p.participantName || '').toLowerCase().includes(q)
      || String(p.phone || '').toLowerCase().includes(q)
      || String(p.trunkNumber ?? '').includes(q)
    );
  }, [allParticipants, search]);

  return (
    <SharedPortalModal
      title="Participants list"
      subtitle={`${competition.name} · ${division.categoryName}${division.groupName ? ` (${division.groupName})` : ''}`}
      badge={<AdminStatusBadge tone="grey">{allParticipants.length} paid</AdminStatusBadge>}
      onClose={onClose}
      footer={(
        <div className="text-xs text-zinc-400 tabular-nums">
          Showing {filtered.length} of {allParticipants.length} paid participants
        </div>
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#141414]/60 px-5 py-3.5 md:px-6">
        <AdminSearchBar
          id="category-participants-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch('')}
          placeholder="Search by name, phone, or trunk number"
        />
        {onGoCheckIn && (
          <AdminButton
            variant="secondary"
            onClick={() => {
              onClose();
              onGoCheckIn();
            }}
          >
            Edit attendance
          </AdminButton>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
        {filtered.length === 0 ? (
          <div className="p-6">
            <AdminEmptyState
              icon={Users}
              title={search ? 'No participants found' : 'No paid participants yet'}
              description={search ? 'Try a different name, phone number, or trunk number.' : 'Confirmed paid participants in this category will appear here.'}
            />
          </div>
        ) : (
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-white/10 bg-[#1a1a1a] text-xs font-medium text-zinc-400">
              <tr>
                <th className="w-28 px-4 py-3">Trunk</th>
                <th className="px-4 py-3">Participant</th>
                <th className="w-40 px-4 py-3">Check-in</th>
                <th className="w-40 px-4 py-3 text-right">Round status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.map((p) => {
                const inCurrentRound = activeHeat && activeSet.has(p.id);
                const readyForRound = p.isVerified && p.trunkNumber != null;
                return (
                  <tr key={p.id} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {p.trunkNumber != null
                        ? <span className="text-[#fb784b]">#{p.trunkNumber}</span>
                        : <span className="text-zinc-500">Not assigned</span>}
                    </td>
                    <td className="truncate px-4 py-3 font-medium text-white" title={p.participantName}>
                      {p.participantName}
                    </td>
                    <td className="px-4 py-3">
                      <AdminStatusBadge tone={readyForRound ? 'green' : 'amber'}>
                        {readyForRound ? 'Ready' : 'No trunk no.'}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {inCurrentRound ? (
                        <AdminStatusBadge tone="green">In {ROUND_META[activeHeat.round]?.title.toLowerCase()}</AdminStatusBadge>
                      ) : readyForRound ? (
                        <AdminStatusBadge tone="grey">Ready</AdminStatusBadge>
                      ) : (
                        <AdminStatusBadge tone="grey">Not ready</AdminStatusBadge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </SharedPortalModal>
  );
}

function ComparisonResultsTable({ compHeat, judges }) {
  const submittedJudgeSet = new Set(compHeat?.submittedJudgeIds || []);
  const hasVotes = (compHeat?.judgesSubmitted ?? 0) > 0;
  const rows = compHeat?.liveResults?.rows || [];

  return (
    <table className="w-full min-w-max border-collapse text-left text-sm">
      <thead className="sticky top-0 z-20 border-b border-white/10 bg-[#1a1a1a] text-xs font-medium text-zinc-400">
        <tr>
          <th className="sticky left-0 z-30 w-[56px] bg-[#1a1a1a] px-3 py-3">#</th>
          <th className="sticky left-[56px] z-30 w-[88px] bg-[#1a1a1a] px-3 py-3">Trunk no.</th>
          <th className="sticky left-[144px] z-30 w-[200px] min-w-[160px] border-r border-white/10 bg-[#1a1a1a] px-3 py-3">Name</th>
          {judges.map((judge) => {
            const hasSubmitted = submittedJudgeSet.has(judge.id);
            return (
              <th key={judge.id} className="w-[120px] min-w-[110px] px-3 py-2.5 text-center">
                <div className="truncate font-semibold text-zinc-200" title={judge.name}>{judge.name}</div>
                <div className={`mt-0.5 text-[10px] font-medium ${hasSubmitted ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {hasSubmitted ? 'Submitted' : 'Waiting'}
                </div>
              </th>
            );
          })}
          <th className="sticky right-0 z-30 w-[124px] border-l border-white/10 bg-[#1a1a1a] px-3 py-3 text-right">
            Total votes
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-white/[0.06]">
        {rows.map((row) => {
          const judgeVoteSet = new Set(row.votedByJudgeIds || []);
          return (
            <tr key={row.registrationId} className="group hover:bg-[#1f1f1f]">
              <td className="sticky left-0 z-10 w-[56px] bg-[#171717] px-3 py-3 font-semibold text-white tabular-nums group-hover:bg-[#1f1f1f]">
                {hasVotes && row.position != null ? row.position : '—'}
              </td>
              <td className="sticky left-[56px] z-10 w-[88px] bg-[#171717] px-3 py-3 font-semibold text-[#fb784b] tabular-nums group-hover:bg-[#1f1f1f]">
                #{row.participant?.trunkNumber ?? '—'}
              </td>
              <td className="sticky left-[144px] z-10 w-[200px] min-w-[160px] truncate border-r border-white/10 bg-[#171717] px-3 py-3 font-medium text-white group-hover:bg-[#1f1f1f]" title={row.participant?.participantName}>
                {row.participant?.participantName || '—'}
              </td>
              {judges.map((judge) => {
                const hasSubmitted = submittedJudgeSet.has(judge.id);
                const marked = judgeVoteSet.has(judge.id);
                return (
                  <td key={judge.id} className="px-3 py-3 text-center tabular-nums">
                    {!hasSubmitted ? null : marked ? (
                      <span className="font-bold text-emerald-400">✓</span>
                    ) : (
                      <span className="text-zinc-500">—</span>
                    )}
                  </td>
                );
              })}
              <td className="sticky right-0 z-10 w-[124px] border-l border-white/10 bg-[#171717] px-3 py-3 text-right font-semibold text-white tabular-nums group-hover:bg-[#1f1f1f]">
                <div className="inline-flex items-center justify-end gap-1.5">
                  {hasVotes && row.isTied && <AdminStatusBadge tone="amber">Tie</AdminStatusBadge>}
                  <span>{hasVotes ? row.votes : '—'}</span>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ComparisonRoundModal({
  competition,
  division,
  dash,
  busy,
  onClose,
  onOpenHeat,
  onCloseHeat,
}) {
  const judges = useMemo(() => dash?.judges || [], [dash?.judges]);
  const comparisons = useMemo(() => division?.comparisons || [], [division?.comparisons]);
  const liveComp = comparisons.find((c) => c.status === 'OPEN') || null;
  const closedComps = useMemo(
    () => [...comparisons.filter((c) => c.status === 'CLOSED')].reverse(),
    [comparisons]
  );

  const verifiedWithTrunk = useMemo(
    () => (division?.participants || []).filter((p) => p.isVerified && p.trunkNumber != null),
    [division?.participants]
  );

  const [selectedIds, setSelectedIds] = useState([]);
  const [search, setSearch] = useState('');
  const [picks, setPicks] = useState('1');
  const [viewingHistory, setViewingHistory] = useState(null);
  const [confirmState, setConfirmState] = useState(null);

  const latestSavedAdvancingSet = useMemo(() => {
    const savedElims = (division?.rounds || []).filter((r) => r.round === 1 && r.status === 'CLOSED' && r.decisionSaved);
    const latest = savedElims[savedElims.length - 1];
    return latest ? new Set(latest.advancementIds || []) : new Set();
  }, [division?.rounds]);

  const filteredAthletes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? verifiedWithTrunk.filter((p) =>
          String(p.participantName || '').toLowerCase().includes(q)
          || String(p.trunkNumber ?? '').includes(q)
        )
      : verifiedWithTrunk;
    if (latestSavedAdvancingSet.size === 0) return list;
    return [...list].sort((a, b) => {
      const aAdv = latestSavedAdvancingSet.has(a.id) ? 1 : 0;
      const bAdv = latestSavedAdvancingSet.has(b.id) ? 1 : 0;
      if (aAdv !== bAdv) return bAdv - aAdv;
      return (a.trunkNumber ?? 0) - (b.trunkNumber ?? 0);
    });
  }, [verifiedWithTrunk, search, latestSavedAdvancingSet]);

  const maxPicks = Math.max(0, selectedIds.length - 1);
  const parsedPicks = Number(picks);
  const picksValid = maxPicks >= 1 && picks.trim() !== '' && Number.isInteger(parsedPicks) && parsedPicks >= 1 && parsedPicks <= maxPicks;
  const otherHeatOpen = Boolean(dash?.openHeat) && !liveComp;
  const otherOpenCat = getOpenHeatCategoryName(dash, division.categoryId);

  let startDisabledReason = '';
  if (otherHeatOpen && otherOpenCat) {
    startDisabledReason = `Close the live round in ${otherOpenCat} first.`;
  } else if (otherHeatOpen && dash?.openHeat) {
    startDisabledReason = `Close "${dash.openHeat.label || 'the live round'}" first.`;
  } else if (selectedIds.length < 2) {
    startDisabledReason = 'Select 2 to 5 athletes to compare.';
  } else if (!picksValid) {
    startDisabledReason = `Picks per judge must be between 1 and ${maxPicks}.`;
  }

  const toggleAthlete = (id) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  };

  const handleStartConfirmed = async () => {
    setConfirmState(null);
    await onOpenHeat({
      round: 1,
      comparison: true,
      categoryId: division.categoryId,
      ...(division.groupId ? { groupId: division.groupId } : {}),
      participantIds: selectedIds,
      selectionLimit: parsedPicks,
    });
    setSelectedIds([]);
    setPicks('1');
  };

  const handleCloseConfirmed = async () => {
    setConfirmState(null);
    if (liveComp?.heatId) await onCloseHeat(liveComp, { skipConfirm: true });
  };

  if (viewingHistory) {
    return (
      <SharedPortalModal
        title={`Comparison ${viewingHistory.comparisonNumber}`}
        subtitle={`${competition.name} · ${division.categoryName} · ${viewingHistory.trunkSummary}`}
        badge={<AdminStatusBadge tone="green">Closed</AdminStatusBadge>}
        onClose={() => setViewingHistory(null)}
        footer={(
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
            <span>Judges submitted: <strong className="text-white">{viewingHistory.judgesSubmitted} / {viewingHistory.totalJudges}</strong></span>
            <span>Read-only comparison results</span>
          </div>
        )}
      >
        <div className="shrink-0 border-b border-white/[0.08] bg-[#141414]/60 px-5 py-3 md:px-6">
          <button
            type="button"
            onClick={() => setViewingHistory(null)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-[#fb784b]"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Back to Comparison round
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
          <ComparisonResultsTable compHeat={viewingHistory} judges={judges} />
        </div>
      </SharedPortalModal>
    );
  }

  if (liveComp) {
    const closeWarning = liveComp.judgesSubmitted < liveComp.totalJudges
      ? `${liveComp.judgesSubmitted} of ${liveComp.totalJudges} judges submitted. Close comparison anyway?`
      : `All ${liveComp.totalJudges} judges submitted. Close this comparison?`;
    return (
      <>
        <SharedPortalModal
          title={`Comparison ${liveComp.comparisonNumber}`}
          subtitle={`${competition.name} · ${division.categoryName} · ${liveComp.trunkSummary}`}
          badge={<AdminStatusBadge tone="amber">Live</AdminStatusBadge>}
          onClose={onClose}
          footer={(
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
              <span>Judges submitted: <strong className="text-white">{liveComp.judgesSubmitted} / {liveComp.totalJudges}</strong></span>
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="size-1.5 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
                Updating live
              </span>
            </div>
          )}
        >
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#141414]/60 px-5 py-3.5 md:px-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#222222] px-3 py-1.5 text-xs font-medium text-zinc-300 tabular-nums">
              Picks per judge: <strong className="text-white">{liveComp.target ?? 1}</strong>
            </span>
            <AdminButton
              variant="danger"
              disabled={busy || liveComp.judgesSubmitted === 0}
              title={liveComp.judgesSubmitted === 0 ? 'Available after the first judge submits' : 'Close comparison'}
              onClick={() => setConfirmState({ type: 'CLOSE' })}
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
              Close comparison
            </AdminButton>
          </div>
          {liveComp.judgesSubmitted === 0 && (
            <div className="shrink-0 border-b border-white/[0.06] bg-[#141414]/40 px-5 py-2 text-xs text-zinc-300 md:px-6">
              Waiting for judges&apos; votes
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
            <ComparisonResultsTable compHeat={liveComp} judges={judges} />
          </div>
        </SharedPortalModal>

        <AdminConfirmDialog
          isOpen={confirmState?.type === 'CLOSE'}
          title={`Close Comparison ${liveComp.comparisonNumber}?`}
          message={closeWarning}
          confirmLabel="Close comparison"
          tone="danger"
          busy={busy}
          onConfirm={handleCloseConfirmed}
          onCancel={() => setConfirmState(null)}
        />
      </>
    );
  }

  return (
    <>
      <SharedPortalModal
        title="Comparison round"
        subtitle={`${competition.name} · ${division.categoryName}`}
        badge={
          closedComps.length > 0
            ? <AdminStatusBadge tone="green">{closedComps.length} done</AdminStatusBadge>
            : <AdminStatusBadge tone="grey">Not started</AdminStatusBadge>
        }
        onClose={onClose}
        footer={(
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
            <span>{selectedIds.length} selected (2 to 5)</span>
            <span>Independent — does not change Elimination, Ranking, or Title round</span>
          </div>
        )}
      >
        <div className="shrink-0 space-y-3 border-b border-white/[0.08] bg-[#141414]/60 px-5 py-3.5 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-300">
                <span>Picks per judge</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={picks}
                  onChange={(e) => setPicks(e.target.value.replace(/\D+/g, ''))}
                  onFocus={(e) => e.target.select()}
                  onClick={(e) => e.target.select()}
                  className="h-10 w-16 rounded-lg border border-white/15 bg-[#222222] px-2 text-center text-sm font-semibold text-white tabular-nums focus:border-[#F15A24] focus:outline-none"
                />
              </label>
              <span className="text-xs text-zinc-400 tabular-nums">{selectedIds.length} selected</span>
            </div>
            <AdminButton
              variant="primary"
              disabled={busy || Boolean(startDisabledReason)}
              title={startDisabledReason || 'Start comparison'}
              onClick={() => setConfirmState({ type: 'START' })}
            >
              <Play className="size-4" aria-hidden="true" />
              Start comparison
            </AdminButton>
          </div>
          {startDisabledReason && (
            <p className="text-xs text-amber-300">{startDisabledReason}</p>
          )}
          <AdminSearchBar
            id="comparison-athlete-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch('')}
            placeholder="Search athletes by name or trunk number"
          />
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-auto overscroll-contain p-5 [-webkit-overflow-scrolling:touch] md:p-6">
          <div>
            <p className="mb-2.5 text-xs font-semibold text-zinc-300">Athletes to compare (select 2 to 5)</p>
            {filteredAthletes.length === 0 ? (
              <AdminEmptyState icon={Users} title="No matching athletes" description="Try another name or trunk number." />
            ) : (
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#141414]">
                {filteredAthletes.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  const disabled = !checked && selectedIds.length >= 5;
                  return (
                    <label
                      key={p.id}
                      className={`flex items-center gap-3 px-4 py-2.5 text-sm ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-white/[0.03]'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleAthlete(p.id)}
                        className="h-4 w-4 accent-[#F15A24]"
                      />
                      <span className="w-12 font-semibold text-[#fb784b] tabular-nums">#{p.trunkNumber}</span>
                      <span className="flex-1 truncate font-medium text-white">{p.participantName}</span>
                      {latestSavedAdvancingSet.has(p.id) && (
                        <AdminStatusBadge tone="green">Advancing</AdminStatusBadge>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {closedComps.length > 0 && (
            <div>
              <p className="mb-2.5 text-xs font-semibold text-zinc-300">Past comparisons</p>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#141414]">
                {closedComps.map((c) => (
                  <button
                    key={c.heatId}
                    type="button"
                    onClick={() => setViewingHistory(c)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-white/[0.03]"
                  >
                    <span className="font-medium text-white">
                      Comparison {c.comparisonNumber} · <span className="text-zinc-400">{c.trunkSummary}</span>
                    </span>
                    <AdminStatusBadge tone="green">Closed</AdminStatusBadge>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </SharedPortalModal>

      <AdminConfirmDialog
        isOpen={confirmState?.type === 'START'}
        title="Start comparison?"
        message={`Send ${selectedIds.length} selected athlete(s) to judges. Each judge picks ${parsedPicks}.`}
        confirmLabel="Start comparison"
        tone="primary"
        busy={busy}
        onConfirm={handleStartConfirmed}
        onCancel={() => setConfirmState(null)}
      />
    </>
  );
}

/**
 * 5-button row under the category header:
 * Elimination round, Ranking, Title round, Comparison round, and Participants list.
 */
export function CategoryRoundButtons({
  competition,
  division,
  dash,
  busy,
  onGoCheckIn,
  onOpenHeat,
  onCloseHeat,
  onReopenHeat,
  onCancelHeat,
  onUnlockJudgeSheet,
  onSaveRankingOrder,
  onSaveRanking,
  onResetRanking,
  onSaveAdvancements,
  onUnsavedChange = null,
  showComparisonTile = false,
  openModal: controlledOpenModal = undefined,
  onOpenModalChange = null,
}) {
  const [internalOpenModal, setInternalOpenModal] = useState(null);
  const openModal = controlledOpenModal !== undefined ? controlledOpenModal : internalOpenModal;
  const setOpenModal = (val) => {
    if (onOpenModalChange) onOpenModalChange(val);
    else setInternalOpenModal(val);
  };

  const elimHeat = getLatestRoundHeat(division, 1);
  const rankHeat = getLatestRoundHeat(division, 2);
  const titleHeat = getLatestRoundHeat(division, 3);
  const comparisons = division?.comparisons || [];
  const liveComp = comparisons.find((c) => c.status === 'OPEN');
  const closedCompCount = comparisons.filter((c) => c.status === 'CLOSED').length;
  const comparisonBadge = liveComp
    ? { tone: 'amber', label: 'Live' }
    : closedCompCount > 0
      ? { tone: 'green', label: `${closedCompCount} done` }
      : { tone: 'grey', label: 'Not started' };

  const elimHistory = useMemo(() => division?.eliminationHistory || [], [division?.eliminationHistory]);
  const liveElim = (division?.rounds || []).find((r) => r.round === 1 && r.status === 'OPEN') || null;
  const closedElims = (division?.rounds || []).filter((r) => r.round === 1 && r.status === 'CLOSED');
  const closedElimCount = closedElims.length;
  const elimBadge = liveElim
    ? { tone: 'amber', label: `Elimination ${liveElim.eliminationNumber || 1} · Live` }
    : closedElimCount > 0
      ? { tone: 'green', label: `${closedElimCount} done` }
      : { tone: 'grey', label: 'Not started' };
  const buttons = [
    { id: 1, label: 'Elimination round', icon: Vote, badge: elimBadge },
    { id: 2, label: 'Ranking', icon: ListOrdered, badge: roundBadge(rankHeat) },
    { id: 3, label: 'Title round', icon: Crown, badge: roundBadge(titleHeat) },
    ...(showComparisonTile
      ? [{ id: 'COMPARISON', label: 'Comparison round', icon: ArrowLeftRight, badge: comparisonBadge }]
      : []),
    { id: 'PARTICIPANTS', label: 'Participants list', icon: Users, badge: { tone: 'grey', label: `${(division?.participants || []).length}` } },
  ];

  const gridCols = showComparisonTile
    ? 'grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5'
    : 'grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <>
      <div className={`grid ${gridCols}`}>
        {buttons.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={String(id)}
            type="button"
            onClick={() => setOpenModal(id)}
            className="flex h-full min-h-[76px] items-start gap-3 rounded-2xl border border-white/10 bg-[#1a1a1a] px-4 py-3.5 text-left transition-colors hover:border-[#F15A24]/60 hover:bg-[#202020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70"
          >
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F15A24]/12 text-[#fb784b]">
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              <span className="text-[15px] leading-snug font-semibold text-white">{label}</span>
              <AdminStatusBadge tone={badge.tone} className="text-[11px]">{badge.label}</AdminStatusBadge>
            </span>
          </button>
        ))}
      </div>

      {(openModal === 1 || openModal === 2 || openModal === 3) && (
        <RoundModal
          round={openModal}
          competition={competition}
          division={division}
          dash={dash}
          busy={busy}
          onClose={() => setOpenModal(null)}
          onGoCheckIn={onGoCheckIn}
          onOpenHeat={onOpenHeat}
          onCloseHeat={onCloseHeat}
          onReopenHeat={onReopenHeat}
          onCancelHeat={onCancelHeat}
          onUnlockJudgeSheet={onUnlockJudgeSheet}
          onSaveRankingOrder={onSaveRankingOrder}
          onSaveRanking={onSaveRanking}
          onResetRanking={onResetRanking}
          onSaveAdvancements={onSaveAdvancements}
          onUnsavedChange={onUnsavedChange}
        />
      )}

      {openModal === 'COMPARISON' && (
        <ComparisonRoundModal
          competition={competition}
          division={division}
          dash={dash}
          busy={busy}
          onClose={() => setOpenModal(null)}
          onOpenHeat={onOpenHeat}
          onCloseHeat={onCloseHeat}
        />
      )}

      {openModal === 'PARTICIPANTS' && (
        <ParticipantsListModal
          competition={competition}
          division={division}
          onClose={() => setOpenModal(null)}
          onGoCheckIn={onGoCheckIn}
        />
      )}
    </>
  );
}
