import { CONFIRMED_PAID_WHERE, publicPaymentStatus } from './paymentSettlement.service.js';
import crypto from 'node:crypto';
import { getPrismaClient } from '../config/prisma.js';
import { HttpError } from '../utils/httpError.js';
import { categoryMatchesMeasurements, categoryMatchesGender } from './categoryRules.js';

/**
 * LIVE ROUND-BASED SCORING
 * ------------------------------------------------------------------
 * Round 1 (Form 1) — Elimination voting, per category (or category group).
 *   Every judge marks an "X" next to the trunk numbers they prefer.
 *   Votes = number of judges who marked a participant. Highest votes on top.
 *   Admin may run a tie-break (Form 1 again) between participants with equal
 *   votes. The tie-break winner keeps the position, the loser(s) are OUT.
 *   Admin confirms who qualifies for Round 2 (normally the single leader).
 *
 * Round 2 (Form 2) — Ranking, no elimination.
 *   Judges give every finalist unique points. Highest total
 *   wins. Equal totals may be re-judged (tie-break, ranking only among them).
 *
 * Round 3 (Form 3) — Titles.
 *   Admin opens one title at a time. Judges vote one trunk number for that
 *   title. Equal top votes may be re-judged using only the tied participants.
 *   An awarded participant can optionally be excluded from future titles.
 *
 * Privacy: the judge endpoints only ever expose trunk numbers.
 */

export const LIVE_HEAT_STATUS = Object.freeze({
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
});

export const STANDARD_TITLES = [
  'Overall Champion',
  'First Runner-Up',
  'Second Runner-Up',
];

export const PLACING_TITLES = [
  'Category Winner',
  'Overall Champion',
  'First Runner-Up',
  'Second Runner-Up',
];

export const AWARD_TITLES = [
  'Best Poser',
  'Most Improved Body Builder',
];

export function isPlacingTitle(title) {
  const norm = String(title || '').trim().toLowerCase();
  return PLACING_TITLES.some((t) => t.toLowerCase() === norm);
}

export function placingOrderIndex(title) {
  const norm = String(title || '').trim().toLowerCase();
  const idx = PLACING_TITLES.findIndex((t) => t.toLowerCase() === norm);
  return idx === -1 ? 999 : idx;
}

const ELIGIBLE_REGISTRATION_WHERE = CONFIRMED_PAID_WHERE;

const VERIFIED_ELIGIBLE_WHERE = {
  ...CONFIRMED_PAID_WHERE,
};

export function hasVerifiedAttendance(reg) {
  return Boolean(reg && reg.registrationStatus === 'CONFIRMED' && reg.paymentStatus === 'PAID' && (!Object.hasOwn(reg, 'payment') || publicPaymentStatus(reg) === 'PAID'));
}

export function shouldAutoCloseHeat(submittedJudgeIds, activePanelJudgeIds) {
  const panel = [...new Set(asIdArray(activePanelJudgeIds))];
  if (panel.length === 0) return false;
  const submitted = new Set(asIdArray(submittedJudgeIds));
  return panel.every((id) => submitted.has(id));
}

function generateAccessToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function asIdArray(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v) : [];
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function divisionKeyOf(categoryId, groupId) {
  return groupId ? `${categoryId}:${groupId}` : categoryId;
}

function toIso(date) {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function cleanGymName(reg) {
  if (!reg) return '';
  if (
    reg.representingType === 'INDIVIDUAL' ||
    (reg.gymName && reg.gymName.toLowerCase().includes('individual'))
  ) {
    return 'Individual';
  }
  return reg.gymName || 'Individual';
}

/**
 * Wraps "table does not exist" errors (migration not applied) into a clear message.
 */
function rethrowMigrationHint(err) {
  if (err?.code === 'P2021' || err?.code === 'P2022' || /live_heats|live_competition_states|live_heat_submissions|access_token|verified_at/.test(String(err?.message || '')) && /does not exist/.test(String(err?.message || ''))) {
    throw new HttpError(
      503,
      'Live scoring tables are missing. Please run the database migration (npx prisma migrate deploy) on the server.'
    );
  }
  throw err;
}

async function withMigrationHint(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return rethrowMigrationHint(err);
  }
}

// ---------------------------------------------------------------------------
// Judge panel & private links
// ---------------------------------------------------------------------------

/**
 * Returns the active judges of a competition. Guarantees every judge has an
 * assignment row with a private access token (used for the judge's personal link).
 */
async function recordLiveHeatAudit(tx, {
  heatId = null,
  competitionId,
  categoryId = null,
  admin = null,
  action,
  oldValues = {},
  newValues = {},
}) {
  if (!tx?.liveHeatAudit) return;
  await tx.liveHeatAudit.create({
    data: {
      heatId,
      competitionId,
      categoryId,
      adminId: admin?.id || null,
      adminEmail: admin?.email || null,
      action,
      oldValues,
      newValues,
    },
  });
}

function roundDisplayName(round) {
  if (Number(round) === 1) return 'Elimination round';
  if (Number(round) === 2) return 'Ranking';
  if (Number(round) === 3) return 'Title round';
  return `Round ${round}`;
}

export async function getCompetitionPanel(competitionId, prisma = getPrismaClient()) {
  const judges = await prisma.judge.findMany({
    where: {
      isActive: true,
      OR: [{ competitionId }, { assignments: { some: { competitionId } } }],
    },
    include: {
      assignments: {
        select: { competitionId: true, accessToken: true },
      },
    },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
  });

  const panel = [];
  for (const judge of judges) {
    let judgeToken = judge.accessToken;
    if (!judgeToken) {
      const nextToken = generateAccessToken();
      await prisma.judge.updateMany({
        where: { id: judge.id, accessToken: null },
        data: { accessToken: nextToken },
      });
      const refreshed = await prisma.judge.findUnique({ where: { id: judge.id }, select: { accessToken: true } });
      judgeToken = refreshed?.accessToken || nextToken;
    }

    const assignedIds = [...new Set((judge.assignments || []).map((a) => a.competitionId))];
    if (!assignedIds.includes(competitionId)) {
      await prisma.competitionJudge.upsert({
        where: { competitionId_judgeId: { competitionId, judgeId: judge.id } },
        create: { competitionId, judgeId: judge.id, accessToken: generateAccessToken() },
        update: {},
      });
      assignedIds.push(competitionId);
    }

    panel.push({
      id: judge.id,
      name: judge.name,
      phone: judge.phone || null,
      email: judge.email || null,
      city: judge.city || null,
      designation: judge.designation || 'Judge',
      isActive: Boolean(judge.isActive),
      accessToken: judgeToken,
      assignedCompetitionIds: assignedIds,
    });
  }
  return panel;
}

export async function regenerateJudgeLink(_competitionId, judgeId) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const judge = await prisma.judge.findUnique({ where: { id: judgeId } });
    if (!judge) {
      throw new HttpError(404, 'Judge not found.');
    }
    const newToken = generateAccessToken();
    const updated = await prisma.judge.update({
      where: { id: judgeId },
      data: { accessToken: newToken },
    });
    return { judgeId, accessToken: updated.accessToken };
  });
}

// ---------------------------------------------------------------------------
// Helpers: participants & heats
// ---------------------------------------------------------------------------

const PARTICIPANT_SELECT = {
  id: true,
  trunkNumber: true,
  participantName: true,
  gymName: true,
  representingType: true,
  district: true,
  categoryId: true,
  groupId: true,
  gender: true,
  registrationStatus: true,
  paymentStatus: true,
  weightKg: true,
  heightCm: true,
  verifiedAt: true,
  payment: { select: { status: true, manualConfirmation: true, verificationSource: true,
    cashfreeConfirmedAt: true, cashfreeOrderId: true, cashfreePaymentId: true } },
};

async function loadCompetition(prisma, competitionId) {
  const competition = await prisma.competition.findUnique({
    where: { id: competitionId },
    include: {
      categories: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { groups: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
      },
    },
  });
  if (!competition) throw new HttpError(404, 'Competition not found.');
  return competition;
}

async function getOrCreateState(prisma, competitionId) {
  const existing = await prisma.liveCompetitionState.findUnique({ where: { competitionId } });
  if (existing) return existing;
  try {
    return await prisma.liveCompetitionState.create({ data: { competitionId } });
  } catch (err) {
    if (err?.code === 'P2002') {
      return prisma.liveCompetitionState.findUnique({ where: { competitionId } });
    }
    throw err;
  }
}

function participantView(reg, categoriesById) {
  if (!reg) return null;
  const category = categoriesById.get(reg.categoryId);
  const group = category?.groups?.find((g) => g.id === reg.groupId) || null;
  return {
    id: reg.id,
    trunkNumber: reg.trunkNumber ?? null,
    participantName: reg.participantName,
    gymName: cleanGymName(reg),
    district: reg.district || '',
    categoryId: reg.categoryId,
    categoryName: category?.name || '',
    groupName: group?.name || null,
    registrationStatus: reg.registrationStatus,
    paymentStatus: reg.paymentStatus,
    verifiedAt: toIso(reg.verifiedAt),
  };
}

function compareTrunk(a, b) {
  const ta = a?.trunkNumber ?? Number.MAX_SAFE_INTEGER;
  const tb = b?.trunkNumber ?? Number.MAX_SAFE_INTEGER;
  return ta - tb;
}

/**
 * Compares tie-break vectors level by level. Levels are only compared when both
 * participants took part in that tie-break.
 */
function compareTiebreakLevels(aLevels, bLevels, direction) {
  const len = Math.max(aLevels.length, bLevels.length);
  for (let i = 0; i < len; i++) {
    const a = aLevels[i];
    const b = bLevels[i];
    if (a == null || b == null) continue;
    if (a !== b) return direction === 'desc' ? b - a : a - b;
  }
  return 0;
}

function assignPositions(rows, primaryKey, direction) {
  // rows must be pre-sorted. Equal primary + equal comparable tiebreak levels => same position.
  let position = 0;
  let previous = null;
  rows.forEach((row, index) => {
    if (row.eliminated) {
      row.position = null;
      return;
    }
    const isTie =
      previous &&
      !previous.eliminated &&
      previous[primaryKey] === row[primaryKey] &&
      compareTiebreakLevels(previous.tiebreaks, row.tiebreaks, direction) === 0;
    if (!isTie) position = index + 1;
    row.position = position;
    previous = row;
  });

  const byPosition = new Map();
  rows.forEach((row) => {
    if (row.position == null) return;
    if (!byPosition.has(row.position)) byPosition.set(row.position, []);
    byPosition.get(row.position).push(row.registrationId);
  });
  const tieGroups = [];
  for (const [pos, ids] of byPosition.entries()) {
    if (ids.length > 1) tieGroups.push({ position: pos, registrationIds: ids });
    rows.forEach((row) => {
      if (row.position === pos) row.isTied = ids.length > 1;
    });
  }
  tieGroups.sort((a, b) => a.position - b.position);
  return tieGroups;
}

function closedTiebreaksFor(rootHeat, heats) {
  return heats
    .filter((h) => h.parentHeatId === rootHeat.id && h.status === LIVE_HEAT_STATUS.CLOSED)
    .sort((a, b) => new Date(a.closedAt || a.updatedAt) - new Date(b.closedAt || b.updatedAt));
}

function round1Stage(heat) {
  return Number(String(heat.label || '').match(/Stage ([123])\b/)?.[1] || 1);
}

export function advancingIds(root, heats, participantsById, savedAdvancements = {}) {
  const saved = asObject(savedAdvancements);
  if (Object.hasOwn(saved, root.id)) return asIdArray(saved[root.id]);
  const results = computeRound1Results(root, heats, participantsById);
  const active = results.rows.filter((row) => !row.eliminated);
  const limit = Math.min(root.selectionLimit || active.length, active.length);
  if (active.length <= limit) return active.map((row) => row.registrationId);
  return active.slice(0, limit).map((row) => row.registrationId);
}

/**
 * Computes open places for a cut-off tie-break selection.
 * openPlaces = cut-off - count(clearlyInIds NOT in selectedIds)
 */
export function computeOpenPlacesForSelection(cutoff, clearlyInIds, selectedIds) {
  const limit = Number(cutoff) || 0;
  const selectedSet = new Set(asIdArray(selectedIds));
  const keptClearlyIn = asIdArray(clearlyInIds).filter((id) => !selectedSet.has(id)).length;
  return Math.max(0, limit - keptClearlyIn);
}

function rowTieKey(row) {
  return [row.votes, ...(row.tiebreaks || []).map((v) => v ?? 0)].join(':');
}

/**
 * Detects a tie strictly across the cut-off using votes + closed tie-break counts.
 * Returns null/empty info when ties are fully above or fully below the cut-off.
 */
export function computeCutoffTieInfo(rows, cutoff) {
  const active = (rows || []).filter((r) => !r.eliminated);
  const limit = Number(cutoff) || 0;
  if (limit <= 0 || active.length <= limit) {
    return { hasTie: false, openPlaces: 0, tiedVotes: 0, tiedRows: [], tiedIds: [], clearlyInIds: active.map((r) => r.registrationId) };
  }
  const cutRow = active[limit - 1];
  const nextRow = active[limit];
  if (!cutRow || !nextRow || rowTieKey(cutRow) !== rowTieKey(nextRow)) {
    return { hasTie: false, openPlaces: 0, tiedVotes: 0, tiedRows: [], tiedIds: [], clearlyInIds: active.slice(0, limit).map((r) => r.registrationId) };
  }
  const cutKey = rowTieKey(cutRow);
  const firstIdx = active.findIndex((r) => rowTieKey(r) === cutKey);
  const clearlyInRows = active.slice(0, firstIdx);
  const tiedRows = active.filter((r) => rowTieKey(r) === cutKey);
  return {
    hasTie: tiedRows.length > 1,
    openPlaces: limit - firstIdx,
    tiedVotes: cutRow.votes,
    tiedRows,
    tiedIds: tiedRows.map((r) => r.registrationId),
    clearlyInIds: clearlyInRows.map((r) => r.registrationId),
  };
}

/**
 * ROUND 1 results for one main heat (+ its closed tie-breaks).
 */
export function computeRound1Results(rootHeat, heats, participantsById, voteOverrides = {}) {
  const ids = asIdArray(rootHeat.participantIds);
  const subs = rootHeat.submissions || [];
  const rows = ids.map((id) => {
    const marks = subs.filter((s) => asIdArray(asObject(s.payload).selected).includes(id));
    return {
      registrationId: id,
      votes: Object.hasOwn(asObject(voteOverrides), id) ? Number(voteOverrides[id]) : marks.length,
      judgeVotes: marks.length,
      votedByJudgeIds: marks.map((s) => s.judgeId),
      tiebreaks: [],
      eliminated: false,
      eliminatedInHeatId: null,
      participant: participantsById.get(id) || null,
    };
  });
  const rowById = new Map(rows.map((r) => [r.registrationId, r]));

  const tiebreaks = closedTiebreaksFor(rootHeat, heats);
  tiebreaks.forEach((tb, level) => {
    const tbIds = asIdArray(tb.participantIds);
    const tbSubs = tb.submissions || [];
    const counts = new Map(
      tbIds.map((id) => [
        id,
        tbSubs.filter((s) => asIdArray(asObject(s.payload).selected).includes(id)).length,
      ])
    );
    const max = Math.max(0, ...counts.values());
    tbIds.forEach((id) => {
      const row = rowById.get(id);
      if (!row) return;
      row.tiebreaks[level] = counts.get(id) || 0;
      // Cut-off tie-breaks only reorder athletes within their tied group; never push losers below outsiders.
      const isCutOffTb = tb.heatType === 'TIEBREAK' || String(tb.label || '').includes('Tie-break');
      if (!isCutOffTb && !String(tb.label || '').includes('Admin comparison') && (!/Stage [123]\b/.test(String(rootHeat.label || '')) || round1Stage(rootHeat) === 3) && !row.eliminated && (counts.get(id) || 0) < max) {
        row.eliminated = true;
        row.eliminatedInHeatId = tb.id;
      }
    });
  });

  rows.sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    if (a.votes !== b.votes) return b.votes - a.votes;
    const tb = compareTiebreakLevels(a.tiebreaks, b.tiebreaks, 'desc');
    if (tb !== 0) return tb;
    return compareTrunk(a.participant, b.participant);
  });

  const tieGroups = assignPositions(rows, 'votes', 'desc');
  const leaders = rows.filter((r) => r.position === 1).map((r) => r.registrationId);
  const cutoffTie = computeCutoffTieInfo(rows, rootHeat.selectionLimit);

  return {
    rows,
    tieGroups,
    cutoffTie,
    judgesSubmitted: subs.length,
    tiebreakHeatIds: tiebreaks.map((t) => t.id),
    suggestedQualifierIds: leaders.length === 1 ? leaders : [],
    leaderTie: leaders.length > 1,
  };
}

/**
 * Returns true iff `orderedIds` keeps every athlete within their exact total-score tier
 * (reordering is allowed only INSIDE a tied block — never above a higher total or below a lower one).
 */
export function isValidTieOnlyReorder(rowsByTotals, orderedIds) {
  const ids = asIdArray(orderedIds);
  if (ids.length !== rowsByTotals.length || new Set(ids).size !== ids.length) return false;
  const totalById = new Map(rowsByTotals.map((r) => [r.registrationId, r.total]));
  for (let i = 0; i < ids.length; i += 1) {
    if (!totalById.has(ids[i])) return false;
    if (totalById.get(ids[i]) !== rowsByTotals[i].total) return false;
  }
  return true;
}

/**
 * ROUND 2 results: numeric judge points, highest total first.
 */
export function computeRound2Results(rootHeat, heats, participantsById, orderedIds = []) {
  const ids = asIdArray(rootHeat.participantIds);
  const subs = rootHeat.submissions || [];
  const rows = ids.map((id) => {
    const ranksByJudge = {};
    let total = 0;
    subs.forEach((s) => {
      const rank = Number(asObject(asObject(s.payload).ranks)[id]);
      if (Number.isInteger(rank)) {
        ranksByJudge[s.judgeId] = rank;
        total += rank;
      }
    });
    return {
      registrationId: id,
      total,
      ranksByJudge,
      tiebreaks: [],
      eliminated: false,
      decidedByAdmin: false,
      participant: participantsById.get(id) || null,
    };
  });
  const rowById = new Map(rows.map((r) => [r.registrationId, r]));

  const tiebreaks = closedTiebreaksFor(rootHeat, heats);
  tiebreaks.forEach((tb, level) => {
    const tbIds = asIdArray(tb.participantIds);
    (tb.submissions || []).forEach((s) => {
      const ranks = asObject(asObject(s.payload).ranks);
      tbIds.forEach((id) => {
        const row = rowById.get(id);
        const rank = Number(ranks[id]);
        if (!row || !Number.isInteger(rank)) return;
        row.tiebreaks[level] = (row.tiebreaks[level] || 0) + rank;
      });
    });
    tbIds.forEach((id) => {
      const row = rowById.get(id);
      if (row && row.tiebreaks[level] == null) row.tiebreaks[level] = 0;
    });
  });

  rows.sort((a, b) => {
    if (a.total !== b.total) return b.total - a.total;
    const tb = compareTiebreakLevels(a.tiebreaks, b.tiebreaks, 'desc');
    if (tb !== 0) return tb;
    return compareTrunk(a.participant, b.participant);
  });

  // Group ties using total + all closed tie-break levels so resolved ties disappear
  // and repeated ties show only the athletes still tied.
  const rankKey = (r) => [r.total, ...(r.tiebreaks || []).map((v) => v ?? 0)].join(':');
  const tieGroups = [];
  let idx = 0;
  while (idx < rows.length) {
    const startPos = idx + 1;
    const key = rankKey(rows[idx]);
    let endIdx = idx;
    while (endIdx + 1 < rows.length && rankKey(rows[endIdx + 1]) === key) {
      endIdx += 1;
    }
    const isTied = endIdx > idx;
    for (let j = idx; j <= endIdx; j += 1) {
      rows[j].position = startPos;
      rows[j].isTied = isTied;
      rows[j].setByAdmin = false;
    }
    if (isTied) {
      tieGroups.push({
        position: startPos,
        value: rows[idx].total,
        registrationIds: rows.slice(idx, endIdx + 1).map((r) => r.registrationId),
      });
    }
    idx = endIdx + 1;
  }

  const basePosById = new Map(rows.map((r) => [r.registrationId, r.position]));
  const manualOrder = asIdArray(orderedIds);
  const validManual = manualOrder.length === rows.length
    && new Set(manualOrder).size === manualOrder.length
    && rows.every((row) => manualOrder.includes(row.registrationId));
  if (validManual) {
    rows.sort((a, b) => manualOrder.indexOf(a.registrationId) - manualOrder.indexOf(b.registrationId));
    rows.forEach((row, index) => {
      const nextPos = index + 1;
      const moved = basePosById.get(row.registrationId) !== nextPos;
      row.position = nextPos;
      row.isTied = false;
      row.setByAdmin = moved;
      row.decidedByAdmin = moved;
    });
  }
  return {
    rows,
    tieGroups: validManual ? [] : tieGroups,
    adminRanked: validManual,
    decisionDropped: false,
    hasTiebreakEffect: tiebreaks.length > 0,
    judgesSubmitted: subs.length,
    tiebreakHeatIds: tiebreaks.map((t) => t.id),
  };
}

/**
 * ROUND 3 results: votes per title.
 */
export function computeRound3Results(heat, participantsById, heats = [heat], voteOverrides = {}) {
  const rawTitles = Array.isArray(heat.titles) ? heat.titles : [];
  // Decide placing titles first in priority order, then award titles (awards can overlap).
  const titles = [...rawTitles].sort((a, b) => {
    const ap = isPlacingTitle(a) ? 0 : 1;
    const bp = isPlacingTitle(b) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    if (ap === 0) return placingOrderIndex(a) - placingOrderIndex(b);
    return 0;
  });
  const subs = heat.submissions || [];
  const closedTiebreaks = heat.id ? closedTiebreaksFor(heat, heats) : [];
  const takenPlacingWinnerById = new Map(); // registrationId -> higher placing title name

  return titles.map((title) => {
    const isPlacing = isPlacingTitle(title);
    const counts = new Map();
    const judgesByReg = new Map();
    subs.forEach((s) => {
      const regId = asObject(asObject(s.payload).titles)[title];
      if (typeof regId === 'string' && regId) {
        counts.set(regId, (counts.get(regId) || 0) + 1);
        if (!judgesByReg.has(regId)) judgesByReg.set(regId, []);
        judgesByReg.get(regId).push(s.judgeId);
      }
    });
    let votes = (asIdArray(heat.participantIds).length ? asIdArray(heat.participantIds) : [...counts.keys()])
      .map((registrationId) => ({
        registrationId,
        votes: counts.get(registrationId) || 0,
        judgeVotes: counts.get(registrationId) || 0,
        votedByJudgeIds: judgesByReg.get(registrationId) || [],
        participant: participantsById.get(registrationId) || null,
      }))
      .sort((a, b) => b.votes - a.votes || compareTrunk(a.participant, b.participant));

    const rawOverrides = asObject(voteOverrides);
    const titleOverride = rawOverrides[title] && typeof rawOverrides[title] === 'object' && !Array.isArray(rawOverrides[title])
      ? rawOverrides[title]
      : null;
    const override = titleOverride || (Object.values(rawOverrides).some((v) => typeof v === 'number' || typeof v === 'string') ? rawOverrides : {});
    if (Object.keys(override).length) {
      votes = asIdArray(heat.participantIds).map((registrationId) => ({
        registrationId,
        votes: Object.hasOwn(override, registrationId) ? Number(override[registrationId]) : counts.get(registrationId) || 0,
        judgeVotes: counts.get(registrationId) || 0,
        votedByJudgeIds: judgesByReg.get(registrationId) || [],
        participant: participantsById.get(registrationId) || null,
      })).sort((a, b) => b.votes - a.votes || compareTrunk(a.participant, b.participant));
    }

    // For placing titles, exclude athletes who already won a higher placing
    let resolvedNote = null;
    let eligibleVotes = votes;
    if (isPlacing && takenPlacingWinnerById.size > 0) {
      const topRaw = votes[0];
      if (topRaw && topRaw.votes > 0 && takenPlacingWinnerById.has(topRaw.registrationId)) {
        const higherTitle = takenPlacingWinnerById.get(topRaw.registrationId);
        const trunk = topRaw.participant?.trunkNumber != null ? `#${topRaw.participant.trunkNumber}` : (topRaw.participant?.participantName || 'Athlete');
        resolvedNote = `${trunk} won ${higherTitle}, so ${title} goes to the next highest.`;
      }
      eligibleVotes = votes.filter((v) => !takenPlacingWinnerById.has(v.registrationId));
    }

    const top = eligibleVotes[0]?.votes || 0;
    let leaders = eligibleVotes.filter((v) => v.votes === top && top > 0);
    const tiebreaks = [];
    closedTiebreaks
      .filter((tb) => (Array.isArray(tb.titles) ? tb.titles : []).some((value) => value.toLowerCase() === title.toLowerCase()))
      .forEach((tb) => {
        const ids = asIdArray(tb.participantIds);
        const tbCounts = new Map(ids.map((id) => [id, 0]));
        const tbJudgesByReg = new Map(ids.map((id) => [id, []]));
        (tb.submissions || []).forEach((submission) => {
          const selected = asObject(asObject(submission.payload).titles)[title];
          if (tbCounts.has(selected)) {
            tbCounts.set(selected, (tbCounts.get(selected) || 0) + 1);
            tbJudgesByReg.get(selected).push(submission.judgeId);
          }
        });
        const rows = ids
          .map((registrationId) => ({
            registrationId,
            votes: tbCounts.get(registrationId) || 0,
            votedByJudgeIds: tbJudgesByReg.get(registrationId) || [],
            participant: participantsById.get(registrationId) || null,
          }))
          .sort((a, b) => b.votes - a.votes || compareTrunk(a.participant, b.participant));
        const maxVotes = rows[0]?.votes || 0;
        leaders = rows.filter((row) => row.votes === maxVotes && maxVotes > 0);
        tiebreaks.push({ heatId: tb.id, votes: rows });
      });

    const winnerId = leaders.length === 1 ? leaders[0].registrationId : null;
    if (isPlacing && winnerId) {
      takenPlacingWinnerById.set(winnerId, title);
    }

    return {
      title,
      isPlacing,
      resolvedNote,
      votes,
      winnerId,
      winnerParticipant: winnerId ? participantsById.get(winnerId) || null : null,
      isTied: leaders.length > 1,
      tieRegistrationIds: leaders.length > 1 ? leaders.map((leader) => leader.registrationId) : [],
      tiebreaks,
      tiebreakHeatIds: tiebreaks.map((item) => item.heatId),
    };
  });
}

function heatSummary(heat, participantsById, panel) {
  const submissions = (heat.submissions || []).map((s) => ({
    judgeId: s.judgeId,
    judgeName: panel.find((j) => j.id === s.judgeId)?.name || 'Judge',
    submittedAt: toIso(s.submittedAt),
    payload: s.payload,
  }));
  const submittedIds = new Set(submissions.map((s) => s.judgeId));
  return {
    id: heat.id,
    round: heat.round,
    label: heat.label,
    categoryId: heat.categoryId,
    groupId: heat.groupId,
    parentHeatId: heat.parentHeatId,
    isTiebreak: heat.isTiebreak,
    status: heat.status,
    selectionLimit: heat.selectionLimit,
    titles: Array.isArray(heat.titles) ? heat.titles : [],
    participants: asIdArray(heat.participantIds)
      .map((id) => participantsById.get(id) || { id, trunkNumber: null, participantName: 'Unknown participant' })
      .sort(compareTrunk),
    openedAt: toIso(heat.openedAt),
    closedAt: toIso(heat.closedAt),
    submissions,
    submittedCount: submissions.length,
    totalJudges: panel.length,
    pendingJudges: panel.filter((j) => !submittedIds.has(j.id)).map((j) => ({ id: j.id, name: j.name })),
  };
}

// ---------------------------------------------------------------------------
// Admin: competition list & dashboard
// ---------------------------------------------------------------------------

export async function listLiveCompetitions() {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const competitions = await prisma.competition.findMany({
      where: { isCompleted: false },
      include: {
        categories: { select: { id: true } },
        _count: { select: { registrations: { where: CONFIRMED_PAID_WHERE } } },
        registrations: {
          select: { id: true, registrationStatus: true, paymentStatus: true, trunkNumber: true, verifiedAt: true },
        },
        liveHeats: { select: { id: true, round: true, status: true } },
        assignedJudges: {
          where: { judge: { isActive: true } },
          select: { judgeId: true },
        },
        judges: {
          where: { isActive: true },
          select: { id: true },
        },
      },
      orderBy: [{ eventDate: 'asc' }, { createdAt: 'desc' }],
    });

    return competitions.map((c) => {
      const eligible = c.registrations.filter(
        (r) => r.registrationStatus === 'CONFIRMED' && r.paymentStatus === 'PAID'
      );
      const verified = eligible.filter((r) => r.trunkNumber != null);
      const maxRound = c.liveHeats.reduce((m, h) => (h.status === 'CANCELLED' ? m : Math.max(m, h.round)), 0);
      const judgeIds = new Set([
        ...(c.assignedJudges || []).map((a) => a.judgeId),
        ...(c.judges || []).map((j) => j.id),
      ]);
      return {
        id: c.id,
        name: c.name,
        competitionType: c.competitionType,
        venue: c.venue,
        eventDate: toIso(c.eventDate),
        posterUrl: c.posterUrl,
        registrationFee: c.registrationFee == null ? null : Number(c.registrationFee),
        registrationStats: { total: c._count.registrations },
        isPublished: c.isPublished,
        isRegistrationClosed: c.isRegistrationClosed,
        categoriesCount: c.categories.length,
        totalRegistrations: c.registrations.length,
        eligibleCount: eligible.length,
        withTrunkCount: eligible.filter((r) => r.trunkNumber != null).length,
        verifiedCount: verified.length,
        verifiedWithTrunkCount: verified.filter((r) => r.trunkNumber != null).length,
        judgesCount: judgeIds.size,
        hasOpenHeat: c.liveHeats.some((h) => h.status === LIVE_HEAT_STATUS.OPEN),
        liveRound: maxRound,
      };
    });
  });
}

export async function getLiveDashboard(competitionId) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const competition = await loadCompetition(prisma, competitionId);
    const categoriesById = new Map(competition.categories.map((c) => [c.id, c]));

    const [panel, state, heats, registrations, auditRows] = await Promise.all([
      getCompetitionPanel(competitionId, prisma),
      getOrCreateState(prisma, competitionId),
      prisma.liveHeat.findMany({
        where: { competitionId },
        include: { submissions: { orderBy: { submittedAt: 'asc' } } },
        orderBy: { openedAt: 'asc' },
      }),
      prisma.registration.findMany({
        where: { competitionId },
        select: PARTICIPANT_SELECT,
      }),
      prisma.liveHeatAudit
        ? prisma.liveHeatAudit.findMany({
            where: { competitionId },
            orderBy: { createdAt: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
    ]);

    const participantsById = new Map(
      registrations.map((r) => [r.id, participantView(r, categoriesById)])
    );

    // Category overview with verified attendance & judging eligibility
    const categories = competition.categories.map((cat) => {
      const storedInCat = registrations.filter((r) => r.categoryId === cat.id);
      const inCat = storedInCat.filter((r) => categoryMatchesMeasurements(cat, r.weightKg, r.heightCm) && categoryMatchesGender(cat, r.gender));
      const mismatched = storedInCat.filter((r) => hasVerifiedAttendance(r) && (!categoryMatchesMeasurements(cat, r.weightKg, r.heightCm) || !categoryMatchesGender(cat, r.gender)));
      const paidConfirmed = inCat.filter((r) => r.registrationStatus === 'CONFIRMED' && publicPaymentStatus(r) === 'PAID');
      const verified = paidConfirmed.filter((r) => r.trunkNumber != null);
      const pendingPayment = inCat.filter((r) => r.registrationStatus !== 'CANCELLED' && r.paymentStatus !== 'PAID');
      return {
        id: cat.id,
        name: cat.name,
        gender: cat.gender,
        categoryType: cat.categoryType,
        trunkStart: cat.trunkStart,
        trunkEnd: cat.trunkEnd,
        groups: (cat.groups || []).map((g) => {
          const gVerified = verified.filter((r) => r.groupId === g.id);
          const gPaid = paidConfirmed.filter((r) => r.groupId === g.id);
          return {
            id: g.id,
            name: g.name,
            verifiedCount: gVerified.length,
            eligibleCount: gVerified.length,
            missingTrunkCount: gPaid.filter((r) => r.trunkNumber == null).length,
            unverifiedCount: gPaid.filter((r) => r.trunkNumber == null).length,
            measurementMismatchCount: mismatched.filter((r) => r.groupId === g.id).length,
          };
        }),
        totalRegistrations: storedInCat.length,
        verifiedCount: verified.length,
        eligibleCount: verified.length,
        missingTrunkCount: paidConfirmed.filter((r) => r.trunkNumber == null).length,
        unverifiedCount: paidConfirmed.filter((r) => r.trunkNumber == null).length,
        pendingPaymentCount: pendingPayment.length,
        measurementMismatchCount: mismatched.length,
        notEligibleCount: inCat.length - verified.length,
      };
    });

    const activeHeats = heats.filter((h) => h.status !== LIVE_HEAT_STATUS.CANCELLED);
    const openHeat = heats.find((h) => h.status === LIVE_HEAT_STATUS.OPEN) || null;
    const qualifiers = asObject(state.round1Qualifiers);
    const advancements = asObject(state.round1Advancements);
    const voteOverrides = asObject(state.voteOverrides);
    const rankingOverrides = asObject(state.rankingOverrides);

    const savedAtByHeatId = new Map();
    for (const row of auditRows) {
      if (row.action === 'ROUND_ADVANCEMENT' && row.heatId && !savedAtByHeatId.has(row.heatId)) {
        savedAtByHeatId.set(row.heatId, toIso(row.createdAt));
      }
    }

    const buildRoundEntry = (root, idx, eliminationNumber = null) => {
      const isClosed = root.status === LIVE_HEAT_STATUS.CLOSED;
      let liveResults = null;
      if (root.round === 1) liveResults = computeRound1Results(root, heats, participantsById, asObject(voteOverrides[root.id]));
      else if (root.round === 2) liveResults = computeRound2Results(root, heats, participantsById, asIdArray(rankingOverrides[root.id]));
      else liveResults = computeRound3Results(root, participantsById, heats, asObject(voteOverrides[root.id]));
      const results = isClosed ? liveResults : null;
      const submittedJudgeIds = (root.submissions || []).map((s) => s.judgeId);
      const childTiebreaks = heats
        .filter((h) => h.parentHeatId === root.id)
        .sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt))
        .map((h, tbIdx) => {
          const tbIds = asIdArray(h.participantIds);
          const tbSubs = h.submissions || [];
          const rankedTb = tbIds
            .map((id) => {
              let score = 0;
              if (root.round === 2) {
                tbSubs.forEach((s) => {
                  const r = Number(asObject(asObject(s.payload).ranks)[id]);
                  if (Number.isInteger(r)) score += r;
                });
              } else {
                score = tbSubs.filter((s) => asIdArray(asObject(s.payload).selected).includes(id)).length;
              }
              return { id, trunkNumber: participantsById.get(id)?.trunkNumber ?? null, votes: score };
            })
            .sort((a, b) => b.votes - a.votes || (a.trunkNumber ?? 9999) - (b.trunkNumber ?? 9999));
          const trunkNumbers = rankedTb.map((x) => x.trunkNumber).filter((n) => n != null).sort((a, b) => a - b);
          const pickCount = h.selectionLimit || 1;
          const winnerIds = h.status === LIVE_HEAT_STATUS.CLOSED && tbSubs.length > 0
            ? rankedTb.slice(0, pickCount).map((x) => x.id)
            : [];
          const winnerTrunks = winnerIds
            .map((id) => participantsById.get(id)?.trunkNumber)
            .filter((n) => n != null)
            .sort((a, b) => a - b);
          let resultSummary = '';
          if (h.status === LIVE_HEAT_STATUS.CLOSED && tbSubs.length > 0 && rankedTb.length > 0) {
            const topScore = rankedTb[0].votes;
            const leaders = rankedTb.filter((x) => x.votes === topScore);
            if (leaders.length === 1) {
              resultSummary = `#${leaders[0].trunkNumber ?? '?'} ahead`;
            } else {
              resultSummary = `tied ${leaders.map((x) => `#${x.trunkNumber ?? '?'}`).join(', ')}`;
            }
          }
          return {
            id: h.id,
            tiebreakNumber: tbIdx + 1,
            label: h.label,
            status: h.status,
            target: h.selectionLimit,
            participantIds: tbIds,
            trunkNumbers,
            winnerIds,
            winnerTrunks,
            resultSummary,
            submittedCount: tbSubs.length,
            totalJudges: panel.length,
            openedAt: toIso(h.openedAt),
            closedAt: toIso(h.closedAt),
          };
        });
      return {
        roundNumber: idx + 1,
        ...(eliminationNumber != null ? { eliminationNumber } : {}),
        heatId: root.id,
        round: root.round,
        roundType: root.round === 1 ? 'ELIMINATION' : root.round === 2 ? 'RANKING' : 'TITLE',
        label: root.label,
        status: root.status,
        target: root.selectionLimit,
        titles: Array.isArray(root.titles) ? root.titles : [],
        participantIds: asIdArray(root.participantIds),
        results,
        liveResults,
        judgesSubmitted: submittedJudgeIds.length,
        totalJudges: panel.length,
        submittedJudgeIds,
        tiebreaks: childTiebreaks,
        advancementIds: asIdArray(advancements[root.id]),
        decisionSaved: Object.hasOwn(advancements, root.id),
        rankingSaved: Boolean(asObject(rankingOverrides.__rankingSaves)[root.id]),
        rankingSavedAt: asObject(rankingOverrides.__rankingSaves)[root.id]?.savedAt || null,
        savedAt: savedAtByHeatId.get(root.id) || null,
        openedAt: toIso(root.openedAt),
        closedAt: toIso(root.closedAt),
      };
    };

    const titleAwards = (Array.isArray(state.titleAwards) ? state.titleAwards : []).map((a) => ({
      title: a.title,
      registrationId: a.registrationId,
      excludeFromFutureTitles: Boolean(a.excludeFromFutureTitles),
      categoryId: a.categoryId || null,
      groupId: a.groupId || null,
      participant: participantsById.get(a.registrationId) || null,
    }));

    const effectiveQualifiers = { ...qualifiers };
    Object.entries(asObject(state.categoryPlacements)).forEach(([k, pIds]) => {
      const arr = asIdArray(pIds);
      if (!asIdArray(effectiveQualifiers[k]).length && arr.length > 0) {
        effectiveQualifiers[k] = [arr[0]];
      }
    });

    // Category divisions
    const divisionMap = new Map();
    competition.categories.forEach((cat) => {
      divisionMap.set(cat.id, { categoryId: cat.id, groupId: null });
    });
    activeHeats
      .filter((h) => h.categoryId)
      .forEach((h) => {
        const key = divisionKeyOf(h.categoryId, h.groupId);
        if (!divisionMap.has(key)) divisionMap.set(key, { categoryId: h.categoryId, groupId: h.groupId });
      });
    Object.keys(effectiveQualifiers).forEach((key) => {
      if (!divisionMap.has(key)) {
        const [categoryId, groupId] = key.split(':');
        divisionMap.set(key, { categoryId, groupId: groupId || null });
      }
    });

    const round1Divisions = [...divisionMap.entries()].map(([key, d]) => {
      const cat = categoriesById.get(d.categoryId);
      const group = cat?.groups?.find((g) => g.id === d.groupId) || null;
      const divisionHeats = activeHeats.filter(
        (h) => h.categoryId === d.categoryId && (h.groupId || null) === (d.groupId || null)
      );
      const mainHeats = divisionHeats.filter((h) => !h.isTiebreak).sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
      const comparisonHeats = divisionHeats
        .filter((h) => h.heatType === 'COMPARISON' && h.status !== LIVE_HEAT_STATUS.CANCELLED)
        .sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
      const comparisons = comparisonHeats.map((h, idx) => {
        const ids = asIdArray(h.participantIds);
        const trunkNumbers = ids
          .map((id) => participantsById.get(id)?.trunkNumber)
          .filter((n) => n != null)
          .sort((a, b) => a - b);
        const trunkSummary = trunkNumbers.map((n) => `#${n}`).join(' vs ');
        const submittedJudgeIds = (h.submissions || []).map((s) => s.judgeId);
        return {
          heatId: h.id,
          comparisonNumber: idx + 1,
          label: h.label,
          status: h.status,
          target: h.selectionLimit,
          participantIds: ids,
          trunkNumbers,
          trunkSummary,
          judgesSubmitted: submittedJudgeIds.length,
          totalJudges: panel.length,
          submittedJudgeIds,
          liveResults: computeRound1Results(h, [], participantsById),
          openedAt: toIso(h.openedAt),
          closedAt: toIso(h.closedAt),
        };
      });
      // Permanent Elimination numbering: count ALL MAIN round-1 heats (including CANCELLED) in openedAt order
      const allElimHeats = heats
        .filter((h) => h.categoryId === d.categoryId && (h.groupId || null) === (d.groupId || null) && !h.isTiebreak && h.round === 1)
        .sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
      const elimNumberById = new Map(allElimHeats.map((h, i) => [h.id, i + 1]));
      const eliminationHistory = allElimHeats.map((h, i) => {
        if (h.status === LIVE_HEAT_STATUS.CANCELLED) {
          return {
            heatId: h.id,
            eliminationNumber: i + 1,
            round: 1,
            status: 'CANCELLED',
            label: h.label,
            openedAt: toIso(h.openedAt),
            closedAt: toIso(h.closedAt),
          };
        }
        return buildRoundEntry(h, i, i + 1);
      });
      const rounds = mainHeats.map((root, idx) =>
        buildRoundEntry(root, idx, root.round === 1 ? (elimNumberById.get(root.id) || null) : null)
      );
      const closedMain = mainHeats.filter((h) => h.status === LIVE_HEAT_STATUS.CLOSED);
      const closedElim = closedMain.filter((h) => h.round === 1);
      const stageRoots = [1, 2, 3].map((stage) => [...closedElim].reverse().find((h) => round1Stage(h) === stage) || null);
      const rootHeat = [...closedMain].reverse()[0] || null;
      const isOpen = divisionHeats.some((h) => h.status === LIVE_HEAT_STATUS.OPEN);
      const results = rootHeat
        ? (rootHeat.round === 1
            ? computeRound1Results(rootHeat, heats, participantsById, asObject(voteOverrides[rootHeat.id]))
            : rootHeat.round === 2
              ? computeRound2Results(rootHeat, heats, participantsById, asIdArray(rankingOverrides[rootHeat.id]))
              : computeRound3Results(rootHeat, participantsById, heats, asObject(voteOverrides[rootHeat.id])))
        : null;
      const placementIds = asIdArray(asObject(state.categoryPlacements)[key]);
      const qualifierIds = asIdArray(effectiveQualifiers[key]);
      const hasRound1 = mainHeats.some((h) => h.round === 1);
      const eliminationSkipped = !hasRound1 && auditRows.some((row) =>
        row.action === 'SKIP_ELIMINATION'
        && row.categoryId === d.categoryId
        && ((asObject(row.newValues).groupId || null) === (d.groupId || null))
      );
      const divParticipants = registrations
        .filter((r) =>
          r.categoryId === d.categoryId
          && (!d.groupId || r.groupId === d.groupId)
          && r.registrationStatus === 'CONFIRMED'
          && publicPaymentStatus(r) === 'PAID'
        )
        .map((r) => ({
          ...participantView(r, categoriesById),
          isVerified: hasVerifiedAttendance(r) && r.trunkNumber != null,
          verifiedAt: toIso(r.verifiedAt),
        }))
        .sort(compareTrunk);
      let status = 'NOT_STARTED';
      if (closedMain.length) status = 'RESULTS_READY';
      if (qualifierIds.length) status = 'QUALIFIED';
      if (isOpen) status = 'IN_PROGRESS';
      const categoryWinnersMap = asObject(rankingOverrides.__categoryWinners);
      const savedWinner = categoryWinnersMap[key] || categoryWinnersMap[d.categoryId] || null;
      const categoryWinner = savedWinner && savedWinner.registrationId
        ? {
            ...savedWinner,
            participant: participantsById.get(savedWinner.registrationId) || null,
          }
        : null;
      return {
        divisionKey: key,
        categoryId: d.categoryId,
        groupId: d.groupId,
        categoryName: cat?.name || 'Deleted category',
        groupName: group?.name || null,
        status,
        eliminationSkipped,
        eliminationHistory,
        comparisons: [],
        categoryWinner,
        participants: divParticipants,
        rootHeatId: rootHeat?.id || null,
        results,
        rounds,
        stages: stageRoots.map((root, index) => {
          if (!root) return { stage: index + 1, rootHeatId: null, results: null, target: null, participantCount: null, advancementIds: [], advanceError: null };
          let advancementIds = [];
          let advanceError = null;
          try {
            advancementIds = asIdArray(advancements[root.id]);
            const eligibleNow = new Set(registrations.filter((reg) => cat && reg.categoryId === d.categoryId && hasVerifiedAttendance(reg) && reg.trunkNumber != null && categoryMatchesMeasurements(cat, reg.weightKg, reg.heightCm) && categoryMatchesGender(cat, reg.gender)).map((reg) => reg.id));
            if (advancementIds.some((id) => !eligibleNow.has(id))) {
              throw new HttpError(400, 'An advancing participant is no longer eligible. Update and save this round’s list.');
            }
          }
          catch (error) { advanceError = error.message; }
          return { stage: index + 1, rootHeatId: root.id, results: computeRound1Results(root, heats, participantsById, asObject(voteOverrides[root.id])), target: root.selectionLimit, participantCount: asIdArray(root.participantIds).length, advancementIds, decisionSaved: Object.hasOwn(advancements, root.id), advanceError };
        }),
        qualifierIds,
        qualifiers: qualifierIds.map((id) => participantsById.get(id)).filter(Boolean),
        placementIds,
        placements: placementIds.map((id) => participantsById.get(id)).filter(Boolean),
        categoryTitleAwards: titleAwards.filter((a) => a.categoryId === d.categoryId && (a.groupId || null) === (d.groupId || null)),
      };
    });

    // FINALS (Top Performers: heats where categoryId == null)
    const finalsMain = activeHeats.filter((h) => !h.categoryId && !h.isTiebreak).sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
    const finalsRounds = finalsMain.map((root, idx) => buildRoundEntry(root, idx));

    // ROUND 2 (latest closed ranking in Finals)
    const r2Main = finalsMain.filter((h) => h.round === 2);
    const r2Root = [...r2Main].reverse().find((h) => h.status === LIVE_HEAT_STATUS.CLOSED) || null;
    const round2 = {
      rootHeatId: r2Root?.id || null,
      results: r2Root ? computeRound2Results(r2Root, heats, participantsById, asIdArray(rankingOverrides[r2Root.id])) : null,
      finalistIds: allQualifierIds(effectiveQualifiers),
    };
    round2.finalists = round2.finalistIds.map((id) => participantsById.get(id)).filter(Boolean).sort(compareTrunk);

    // ROUND 3 (closed title votes in Finals)
    const r3Roots = finalsMain.filter(
      (h) => h.round === 3 && h.status === LIVE_HEAT_STATUS.CLOSED
    );
    const titleResultMap = new Map();
    r3Roots.forEach((root) => {
      computeRound3Results(root, participantsById, heats, asObject(voteOverrides[root.id])).forEach((result) => {
        titleResultMap.set(result.title.toLowerCase(), { ...result, rootHeatId: root.id });
      });
    });
    const round3 = {
      heatId: r3Roots[r3Roots.length - 1]?.id || null,
      titleResults: [...titleResultMap.values()],
    };

    const overallTitleAwards = titleAwards.filter((a) => !a.categoryId);

    let stage = 'ROUND1';
    if (activeHeats.some((h) => !h.categoryId && h.round === 2)) stage = 'ROUND2';
    if (activeHeats.some((h) => !h.categoryId && h.round === 3) || overallTitleAwards.length) stage = 'ROUND3';

    const eligibleParticipants = registrations
      .filter((r) => hasVerifiedAttendance(r))
      .map((r) => participantsById.get(r.id))
      .sort(compareTrunk);

    const unverifiedParticipants = registrations
      .filter((r) => r.registrationStatus === 'CONFIRMED' && r.paymentStatus === 'PAID' && r.verifiedAt == null)
      .map((r) => participantsById.get(r.id))
      .sort(compareTrunk);

    return {
      competition: {
        id: competition.id,
        name: competition.name,
        competitionType: competition.competitionType,
        venue: competition.venue,
        eventDate: toIso(competition.eventDate),
        posterUrl: competition.posterUrl,
        isCompleted: competition.isCompleted,
      },
      stage,
      categories,
      judges: panel,
      openHeat: openHeat ? heatSummary(openHeat, participantsById, panel) : null,
      heats: [...heats].reverse().map((h) => heatSummary(h, participantsById, panel)),
      round1: { divisions: round1Divisions },
      round2,
      round3,
      finals: {
        rounds: finalsRounds,
        finalistIds: round2.finalistIds,
        finalists: round2.finalists,
        overallTitleAwards,
        overallChampion: (() => {
          const oc = asObject(rankingOverrides.__overallChampion);
          if (!oc?.registrationId) return null;
          return { ...oc, participant: participantsById.get(oc.registrationId) || null };
        })(),
        confirmedCategoryWinnersCount: round1Divisions.filter((d) => !d.groupId && d.categoryWinner?.registrationId).length,
        totalCategoriesCount: competition.categories.length,
        division: {
          divisionKey: 'FINALS',
          categoryId: null,
          groupId: null,
          categoryName: 'Finals',
          groupName: null,
          status: finalsRounds.some((r) => r.status === 'OPEN') ? 'IN_PROGRESS' : finalsRounds.length ? 'RESULTS_READY' : 'NOT_STARTED',
          rounds: finalsRounds,
          eliminationHistory: finalsRounds.filter((r) => r.round === 1),
          comparisons: [],
          categoryWinner: (() => {
            const oc = asObject(rankingOverrides.__overallChampion);
            if (!oc?.registrationId) return null;
            return { ...oc, participant: participantsById.get(oc.registrationId) || null };
          })(),
          participants: round1Divisions
            .filter((d) => !d.groupId && d.categoryWinner?.registrationId)
            .map((d) => {
              const reg = registrations.find((r) => r.id === d.categoryWinner.registrationId);
              if (!reg) return null;
              return {
                ...participantView(reg, categoriesById),
                isVerified: hasVerifiedAttendance(reg) && reg.trunkNumber != null,
                verifiedAt: toIso(reg.verifiedAt),
                sourceCategoryName: d.categoryName,
              };
            })
            .filter(Boolean)
            .sort(compareTrunk),
        },
      },
      titleAwards,
      overallTitleAwards,
      eligibleParticipants,
      unverifiedParticipants,
      absentParticipants: registrations.filter((r) => hasVerifiedAttendance(r) && r.trunkNumber == null).map((r) => participantsById.get(r.id)).filter(Boolean),
      decisionLog: Array.isArray(state.decisionLog) ? state.decisionLog.slice(-30).reverse() : [],
      standardTitles: STANDARD_TITLES,
      serverTime: new Date().toISOString(),
    };
  });
}

function allQualifierIds(qualifiers) {
  const seen = new Set();
  Object.values(asObject(qualifiers)).forEach((ids) => asIdArray(ids).forEach((id) => seen.add(id)));
  return [...seen];
}

// ---------------------------------------------------------------------------
// Admin: heat lifecycle
// ---------------------------------------------------------------------------

async function assertNoOpenHeat(tx) {
  const open = await tx.liveHeat.findFirst({
    where: { status: LIVE_HEAT_STATUS.OPEN },
    select: {
      id: true,
      label: true,
      categoryId: true,
      competition: { select: { name: true } },
    },
    orderBy: { openedAt: 'desc' },
  });
  if (open) {
    const compName = open.competition?.name || 'another competition';
    if (open.categoryId) {
      const cat = await tx.competitionCategory.findUnique({
        where: { id: open.categoryId },
        select: { name: true },
      });
      if (cat?.name) {
        throw new HttpError(409, `Close the live round in ${compName} › ${cat.name} first.`);
      }
    }
    throw new HttpError(409, `Close the live round in ${compName} first.`);
  }
}

function parseSelectionLimit(raw, max) {
  if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new HttpError(400, 'Selection limit must be a whole number of 1 or more (or empty for no limit).');
  }
  return Math.min(n, max);
}

function cleanTitles(rawTitles) {
  if (!Array.isArray(rawTitles)) return [];
  const seen = new Set();
  const out = [];
  rawTitles.forEach((t) => {
    const title = typeof t === 'string' ? t.trim().replace(/\s+/g, ' ') : '';
    if (!title) return;
    if (title.length > 80) throw new HttpError(400, `Title "${title.slice(0, 30)}…" is too long (max 80 characters).`);
    const key = title.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(title);
  });
  return out;
}

/**
 * Opens a new heat (Form 1 / Form 2 / Form 3) on all judges' screens.
 */
export async function openHeat(competitionId, body = {}, admin = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const competition = await loadCompetition(prisma, competitionId);
    if (competition.isCompleted) {
      throw new HttpError(400, 'This competition is marked completed. Re-open it before scoring.');
    }
    const round = Number(body.round);
    if (![1, 2, 3].includes(round)) throw new HttpError(400, 'Round must be 1, 2 or 3.');

    const panel = await getCompetitionPanel(competitionId, prisma);
    await getOrCreateState(prisma, competitionId);
    if (panel.length === 0) {
      throw new HttpError(400, 'Add at least one active judge to this competition before starting a round.');
    }

    return prisma.$transaction(async (tx) => {
      try {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('live:global'))`;
      } catch {
        /* ignore when not supported */
      }
      await assertNoOpenHeat(tx);

      const parentHeatId = typeof body.parentHeatId === 'string' && body.parentHeatId ? body.parentHeatId : null;
      let data;

      if (parentHeatId) {
        data = await buildTiebreakHeat(tx, competition, round, parentHeatId, body);
      } else if (body.comparison === true) {
        throw new HttpError(400, 'Comparison rounds are no longer supported.');
      } else if (typeof body.categoryId === 'string' && body.categoryId) {
        data = await buildCategoryRoundHeat(tx, competition, round, body);
      } else if (round === 2) {
        data = await buildRound2Heat(tx, competition, body);
      } else if (round === 3) {
        data = await buildRound3Heat(tx, competition, body);
      } else {
        data = await buildFinalsEliminationHeat(tx, competition, body);
      }

      const heat = await tx.liveHeat.create({
        data: { competitionId, round, status: LIVE_HEAT_STATUS.OPEN, ...data },
      });
      await recordLiveHeatAudit(tx, {
        heatId: heat.id,
        competitionId,
        categoryId: heat.categoryId || null,
        admin,
        action: 'OPEN',
        oldValues: {},
        newValues: {
          round: heat.round,
          label: heat.label,
          status: heat.status,
          isTiebreak: heat.isTiebreak,
          heatType: heat.heatType || 'MAIN',
          selectionLimit: heat.selectionLimit,
          titles: Array.isArray(heat.titles) ? heat.titles : [],
          participantCount: asIdArray(heat.participantIds).length,
        },
      });
      return { heat: { id: heat.id, label: heat.label, round: heat.round } };
    });
  });
}

async function eligibleIdsForDivision(tx, competitionId, category, groupId) {
  const regs = await tx.registration.findMany({
    where: {
      competitionId,
      categoryId: category.id,
      ...(groupId ? { groupId } : {}),
      ...VERIFIED_ELIGIBLE_WHERE,
    },
    select: { id: true, trunkNumber: true, participantName: true, gender: true, weightKg: true, heightCm: true },
    orderBy: [{ trunkNumber: 'asc' }, { createdAt: 'asc' }],
  });
  const invalid = regs.filter((reg) => !categoryMatchesMeasurements(category, reg.weightKg, reg.heightCm) || !categoryMatchesGender(category, reg.gender));
  if (invalid.length) throw new HttpError(400, `${invalid.length} verified participant(s) have measurements outside ${category.name}. Correct their category in Check-in before judging.`);
  return regs;
}

async function resolveCategoryScopeParticipants(tx, competition, body, round = 1) {
  const categoryId = typeof body.categoryId === 'string' ? body.categoryId : '';
  const category = competition.categories.find((c) => c.id === categoryId);
  if (!category) throw new HttpError(400, 'Choose a category of this competition.');
  const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
  const group = groupId ? category.groups.find((g) => g.id === groupId) : null;
  if (groupId && !group) throw new HttpError(400, 'Selected group does not belong to this category.');

  const regs = await eligibleIdsForDivision(tx, competition.id, category, groupId);
  const scoredRegs = regs.filter((reg) => reg.trunkNumber != null);
  if (scoredRegs.length === 0) {
    throw new HttpError(400, `No verified participants with trunk numbers in ${category.name}${group ? ` (${group.name})` : ''}. Mark participants present & assign trunk numbers in Check-in first.`);
  }

  let participantIds = scoredRegs.map((reg) => reg.id);
  const customIds = [...new Set(asIdArray(body.participantIds))];
  if (customIds.length > 0) {
    const allowedSet = new Set(participantIds);
    if (customIds.some((id) => !allowedSet.has(id))) {
      throw new HttpError(400, 'One or more selected participants are not verified/eligible in this category.');
    }
    participantIds = scoredRegs.filter((reg) => customIds.includes(reg.id)).map((reg) => reg.id);
  } else if (round === 3) {
    // Title round uses athletes from the latest SAVED closed Ranking of that category (in ranking order).
    // Supports optional body.finalistCount to take the top N. Falls back to latest saved Elimination if no Ranking is saved.
    const state = await getOrCreateState(tx, competition.id);
    const rankingOverrides = asObject(state.rankingOverrides);
    const rankingSaves = asObject(rankingOverrides.__rankingSaves);
    const closedRankings = await tx.liveHeat.findMany({
      where: {
        competitionId: competition.id,
        categoryId,
        groupId,
        round: 2,
        isTiebreak: false,
        status: LIVE_HEAT_STATUS.CLOSED,
      },
      include: { submissions: { orderBy: { submittedAt: 'asc' } } },
      orderBy: { openedAt: 'desc' },
    });
    const latestRanking = closedRankings.find((h) => Boolean(rankingSaves[h.id])) || null;
    if (latestRanking) {
      const byId = new Map(scoredRegs.map((reg) => [reg.id, reg]));
      const r2 = computeRound2Results(latestRanking, [latestRanking], byId, asIdArray(rankingOverrides[latestRanking.id]));
      const rankedIds = r2.rows
        .map((row) => row.registrationId)
        .filter((id) => byId.has(id));
      if (rankedIds.length > 0) {
        const rawTop = body.finalistCount;
        if (rawTop !== undefined && rawTop !== null && rawTop !== '') {
          const parsedTop = Number(rawTop);
          if (!Number.isInteger(parsedTop) || parsedTop < 1 || parsedTop > rankedIds.length) {
            throw new HttpError(400, `Finalists must be a whole number between 1 and ${rankedIds.length}.`);
          }
          participantIds = rankedIds.slice(0, parsedTop);
        } else {
          participantIds = rankedIds;
        }
      }
    } else {
      const closedElims = await tx.liveHeat.findMany({
        where: {
          competitionId: competition.id,
          categoryId,
          groupId,
          round: 1,
          isTiebreak: false,
          status: LIVE_HEAT_STATUS.CLOSED,
        },
        orderBy: { openedAt: 'desc' },
      });
      if (closedElims.length > 0) {
        const state = await getOrCreateState(tx, competition.id);
        const advancements = asObject(state.round1Advancements);
        const latestSaved = closedElims.find((h) => Object.hasOwn(advancements, h.id));
        if (latestSaved) {
          const saved = asIdArray(advancements[latestSaved.id]).filter((id) => scoredRegs.some((reg) => reg.id === id));
          if (saved.length > 0) participantIds = saved;
        }
      }
    }
  } else if (round === 2 || round === 1) {
    // STRICT RULE: only the ticked athletes of the latest SAVED closed Elimination advance.
    // Falls back to all verified participants with trunk numbers only when NO elimination has been saved yet.
    const closedElims = await tx.liveHeat.findMany({
      where: {
        competitionId: competition.id,
        categoryId,
        groupId,
        round: 1,
        isTiebreak: false,
        status: LIVE_HEAT_STATUS.CLOSED,
      },
      orderBy: { openedAt: 'desc' },
    });
    if (closedElims.length > 0) {
      const state = await getOrCreateState(tx, competition.id);
      const advancements = asObject(state.round1Advancements);
      const latestSaved = closedElims.find((h) => Object.hasOwn(advancements, h.id));
      if (latestSaved) {
        const saved = asIdArray(advancements[latestSaved.id]).filter((id) => scoredRegs.some((reg) => reg.id === id));
        if (saved.length === 0) {
          throw new HttpError(400, 'No athletes are ticked to advance in the latest saved elimination.');
        }
        participantIds = saved;
      }
    }
  }
  return { category, categoryId, group, groupId, participantIds };
}

async function buildCategoryRoundHeat(tx, competition, round, body) {
  const { category, categoryId, group, groupId, participantIds } = await resolveCategoryScopeParticipants(tx, competition, body, round);
  const priorMainCount = await tx.liveHeat.count({
    where: { competitionId: competition.id, categoryId, groupId, isTiebreak: false, status: { not: LIVE_HEAT_STATUS.CANCELLED } },
  });
  const roundNumber = priorMainCount + 1;
  const catLabel = `${category.name}${group ? ` (${group.name})` : ''}`;

  if (round === 1) {
    const allElimCount = await tx.liveHeat.count({
      where: { competitionId: competition.id, categoryId, groupId, round: 1, isTiebreak: false },
    });
    const eliminationNumber = allElimCount + 1;
    const rawLimit = body.selectionLimit;
    if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
      throw new HttpError(400, 'Enter how many participants judges must select (at least 1).');
    }
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new HttpError(400, 'Picks per judge must be a whole number of 1 or more.');
    }
    if (parsed > participantIds.length) {
      throw new HttpError(400, `Picks per judge must be between 1 and ${participantIds.length}.`);
    }
    return {
      categoryId,
      groupId,
      isTiebreak: false,
      label: `${catLabel} · Elimination ${eliminationNumber}`,
      selectionLimit: parsed,
      participantIds,
      titles: [],
    };
  }

  if (round === 2) {
    return {
      categoryId,
      groupId,
      isTiebreak: false,
      label: `${catLabel} · Round ${roundNumber} · Ranking`,
      selectionLimit: null,
      participantIds,
      titles: [],
    };
  }

  const titles = cleanTitles(body.titles);
  if (titles.length < 1) throw new HttpError(400, 'Choose at least one title for the Title round.');
  return {
    categoryId,
    groupId,
    isTiebreak: false,
    label: titles.length === 1 ? `${catLabel} · Round ${roundNumber} · ${titles[0]}` : `${catLabel} · Round ${roundNumber} · Titles (${titles.length})`,
    selectionLimit: null,
    participantIds,
    titles,
  };
}

async function resolveFinalsParticipants(tx, competition, body = {}) {
  const state = await getOrCreateState(tx, competition.id);
  const customIds = [...new Set(asIdArray(body.participantIds))];
  let ids = customIds;
  if (ids.length === 0) {
    const priorFinals = await tx.liveHeat.findMany({
      where: { competitionId: competition.id, categoryId: null, isTiebreak: false, status: LIVE_HEAT_STATUS.CLOSED },
      orderBy: { openedAt: 'desc' },
    });
    const advancements = asObject(state.round1Advancements);
    const latestWithAdv = priorFinals.find((h) => Object.hasOwn(advancements, h.id) && asIdArray(advancements[h.id]).length > 0);
    if (latestWithAdv) {
      ids = asIdArray(advancements[latestWithAdv.id]);
    } else {
      // Prioritize confirmed Category Winners from __categoryWinners
      const cwMap = asObject(asObject(state.rankingOverrides).__categoryWinners);
      const confirmedIds = [...new Set(Object.values(cwMap).map((w) => w?.registrationId).filter((v) => typeof v === 'string' && v))];
      ids = confirmedIds.length > 0 ? confirmedIds : allQualifierIds(state.round1Qualifiers);
    }
  }
  if (ids.length === 0) {
    throw new HttpError(400, 'Select at least one verified participant (or confirm category Top Performers) before starting Finals.');
  }
  const regs = await tx.registration.findMany({
    where: { id: { in: ids }, competitionId: competition.id, ...VERIFIED_ELIGIBLE_WHERE },
    select: { id: true, categoryId: true, trunkNumber: true, participantName: true, registrationStatus: true, paymentStatus: true, verifiedAt: true },
  });
  const invalid = regs.filter(
    (r) => r.trunkNumber == null || !hasVerifiedAttendance(r)
  );
  if (invalid.length || regs.length !== ids.length) {
    throw new HttpError(
      400,
      `Some selected participants are not verified/eligible (missing attendance verification, payment, or trunk number): ${invalid
        .map((r) => r.participantName)
        .join(', ') || 'removed registration'}.`
    );
  }
  regs.sort((a, b) => a.trunkNumber - b.trunkNumber);
  return regs.map((r) => r.id);
}

async function nextFinalsRoundNumber(tx, competitionId) {
  const count = await tx.liveHeat.count({
    where: { competitionId, categoryId: null, isTiebreak: false, status: { not: LIVE_HEAT_STATUS.CANCELLED } },
  });
  return count + 1;
}

async function buildFinalsEliminationHeat(tx, competition, body = {}) {
  const participantIds = await resolveFinalsParticipants(tx, competition, body);
  const roundNumber = await nextFinalsRoundNumber(tx, competition.id);
  const rawLimit = body.selectionLimit;
  let selectionLimit = null;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '' && Number(rawLimit) !== 0) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) throw new HttpError(400, 'Select a valid number of X marks (1 or more, or no limit).');
    selectionLimit = Math.min(parsed, participantIds.length);
  }
  return {
    categoryId: null,
    groupId: null,
    isTiebreak: false,
    label: `Finals · Round ${roundNumber} · Elimination`,
    selectionLimit,
    participantIds,
    titles: [],
  };
}

async function buildRound2Heat(tx, competition, body = {}) {
  const participantIds = await resolveFinalsParticipants(tx, competition, body);
  const roundNumber = await nextFinalsRoundNumber(tx, competition.id);
  return {
    categoryId: null,
    groupId: null,
    isTiebreak: false,
    label: `Finals · Round ${roundNumber} · Ranking`,
    selectionLimit: null,
    participantIds,
    titles: [],
  };
}

async function buildRound3Heat(tx, competition, body) {
  const titles = cleanTitles(body.titles);
  if (titles.length < 1) throw new HttpError(400, 'Choose at least one title for the Title round.');
  const completedRanking = await tx.liveHeat.findFirst({
    where: { competitionId: competition.id, categoryId: null, round: 2, isTiebreak: false, status: LIVE_HEAT_STATUS.CLOSED },
    select: { id: true, participantIds: true },
    orderBy: { openedAt: 'desc' },
  });

  const state = await getOrCreateState(tx, competition.id);
  const awards = Array.isArray(state.titleAwards) ? state.titleAwards : [];
  const customIds = [...new Set(asIdArray(body.participantIds))];
  let participantIds = customIds;

  if (participantIds.length === 0) {
    participantIds = asIdArray(completedRanking?.participantIds);
    if (participantIds.length === 0) {
      participantIds = allQualifierIds(state.round1Qualifiers);
    }
    if (participantIds.length === 0) {
      const allEligible = await tx.registration.findMany({
        where: { competitionId: competition.id, ...VERIFIED_ELIGIBLE_WHERE, trunkNumber: { not: null } },
        select: { id: true },
        orderBy: { trunkNumber: 'asc' },
      });
      participantIds = allEligible.map((r) => r.id);
    }
    const excludedIds = new Set(
      awards.filter((award) => !award?.categoryId && award?.excludeFromFutureTitles).map((award) => award.registrationId)
    );
    participantIds = participantIds.filter((id) => !excludedIds.has(id));
  }

  const regs = await tx.registration.findMany({
    where: { id: { in: participantIds }, competitionId: competition.id, ...VERIFIED_ELIGIBLE_WHERE, trunkNumber: { not: null } },
    select: { id: true, trunkNumber: true },
    orderBy: { trunkNumber: 'asc' },
  });
  if (regs.length === 0) {
    throw new HttpError(400, 'Select at least one verified participant with a trunk number for this title.');
  }
  if (regs.length !== participantIds.length) throw new HttpError(400, 'A selected participant is not verified or eligible. Check attendance in Check-in first.');
  const roundNumber = await nextFinalsRoundNumber(tx, competition.id);
  return {
    categoryId: null,
    groupId: null,
    isTiebreak: false,
    label: titles.length === 1 ? `Finals · Round ${roundNumber} · ${titles[0]}` : `Finals · Round ${roundNumber} · Titles (${titles.length})`,
    selectionLimit: null,
    participantIds: regs.map((r) => r.id),
    titles,
  };
}

async function buildTiebreakHeat(tx, competition, round, parentHeatId, body) {
  const parent = await tx.liveHeat.findUnique({
    where: { id: parentHeatId },
    include: { submissions: true },
  });
  if (!parent || parent.competitionId !== competition.id) throw new HttpError(404, 'Original heat not found.');
  if (parent.round !== round) throw new HttpError(400, 'Tie-break must be in the same round as the original heat.');
  const rootId = parent.isTiebreak ? parent.parentHeatId : parent.id;
  const root = await tx.liveHeat.findUnique({ where: { id: rootId }, include: { submissions: true } });
  if (!root || root.status !== LIVE_HEAT_STATUS.CLOSED) {
    throw new HttpError(400, 'Results of the original heat must be revealed before a tie-break.');
  }

  const ids = [...new Set(asIdArray(body.participantIds))];
  if (ids.length < 2) throw new HttpError(400, 'Select at least 2 athletes for the tie-break.');
  const comparison = body.comparison === true;
  const rootIds = new Set(asIdArray(root.participantIds));
  if (ids.some((id) => !rootIds.has(id))) throw new HttpError(400, 'Tie-break participants must have competed in the original form.');

  // Verify they are valid for a tie-break according to the latest results
  const heats = await tx.liveHeat.findMany({
    where: { competitionId: competition.id, round, status: LIVE_HEAT_STATUS.CLOSED },
    include: { submissions: true },
  });
  const participantsById = new Map(asIdArray(root.participantIds).map((id) => [id, { id }]));
  const state = await getOrCreateState(tx, competition.id);
  const voteOverrides = asObject(asObject(state.voteOverrides)[root.id]);
  const rankingOverrides = asIdArray(asObject(state.rankingOverrides)[root.id]);
  let tiedGroup;
  let title = null;
  let tiebreakSelectionLimit = null;
  if (round === 3) {
    const allTitleResults = computeRound3Results(root, participantsById, heats, voteOverrides);
    const reqTitle = typeof body.title === 'string' ? body.title.trim().toLowerCase() : '';
    const result = (reqTitle ? allTitleResults.find((r) => r.title.toLowerCase() === reqTitle) : null)
      || allTitleResults.find((r) => r.isTied)
      || allTitleResults[0];
    title = result?.title || (Array.isArray(root.titles) ? root.titles[0] : null);
    const tiedIds = result?.tieRegistrationIds || [];
    const exactTie = ids.length === tiedIds.length && ids.every((id) => tiedIds.includes(id));
    if (!comparison && (!result?.isTied || !exactTie)) {
      throw new HttpError(400, 'Only all participants tied for this title can enter its tie-break.');
    }
    tiedGroup = { position: null, registrationIds: comparison ? ids : tiedIds };
  } else if (round === 1) {
    const results = computeRound1Results(root, heats, participantsById, voteOverrides);
    const cutoff = Math.min(root.selectionLimit || results.rows.length, results.rows.length);
    const cutoffInfo = results.cutoffTie || computeCutoffTieInfo(results.rows, cutoff);
    const defaultOpenPlaces = cutoffInfo.hasTie
      ? computeOpenPlacesForSelection(cutoff, cutoffInfo.clearlyInIds, ids)
      : 1;
    const requestedLimit = body.selectionLimit !== undefined && body.selectionLimit !== null && body.selectionLimit !== ''
      ? Number(body.selectionLimit)
      : Math.max(1, Math.min(defaultOpenPlaces, ids.length - 1));
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit >= ids.length) {
      throw new HttpError(400, `Picks per judge must be between 1 and ${ids.length - 1}.`);
    }
    tiebreakSelectionLimit = requestedLimit;
    tiedGroup = { position: cutoffInfo.hasTie ? cutoffInfo.clearlyInIds.length + 1 : 1, registrationIds: ids };
  } else {
    // Allow any 2+ athletes from the parent Ranking round to enter a tie-break re-rank
    tiedGroup = { position: 1, registrationIds: ids };
  }

  const regs = await tx.registration.findMany({
    where: { id: { in: ids }, competitionId: competition.id },
    select: { id: true, trunkNumber: true },
    orderBy: { trunkNumber: 'asc' },
  });
  if (regs.some((r) => r.trunkNumber == null)) {
    throw new HttpError(400, 'Every tie-break participant needs a trunk number.');
  }

  let label;
  if (round === 3) {
    label = `${root.label || `Title: ${title || 'Title'}`} · Tie-break`;
  } else if (comparison) {
    label = `${root.label || `Round ${round}`} · Admin comparison`;
  } else if (round === 1 || round === 2) {
    // Number ALL tie-breaks (including CANCELLED) under this parent round so numbers never shift
    const priorTbCount = await tx.liveHeat.count({
      where: { parentHeatId: root.id },
    });
    label = `${root.label || (round === 2 ? 'Ranking' : 'Elimination')} · Tie-break ${priorTbCount + 1}`;
  } else {
    label = `${root.label || `Round ${round}`} · Tie-break (pos ${tiedGroup.position})`;
  }

  return {
    categoryId: root.categoryId,
    groupId: root.groupId,
    parentHeatId: root.id,
    isTiebreak: true,
    heatType: 'TIEBREAK',
    label,
    selectionLimit: round === 1 ? Math.min(tiebreakSelectionLimit, regs.length) : null,
    participantIds: regs.map((r) => r.id),
    titles: round === 3 && title ? [title] : [],
  };
}

async function buildComparisonHeat(tx, competition, body) {
  const categoryId = typeof body.categoryId === 'string' ? body.categoryId : '';
  const category = competition.categories.find((c) => c.id === categoryId);
  if (!category) throw new HttpError(400, 'Choose a category of this competition.');
  const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
  const group = groupId ? category.groups.find((g) => g.id === groupId) : null;
  if (groupId && !group) throw new HttpError(400, 'Selected group does not belong to this category.');

  const selectedIds = [...new Set(asIdArray(body.participantIds))];
  if (selectedIds.length < 2 || selectedIds.length > 5) {
    throw new HttpError(400, 'Select between 2 and 5 athletes to compare.');
  }

  const regs = await tx.registration.findMany({
    where: {
      id: { in: selectedIds },
      competitionId: competition.id,
      categoryId,
      ...(groupId ? { groupId } : {}),
      ...VERIFIED_ELIGIBLE_WHERE,
      trunkNumber: { not: null },
    },
    select: { id: true, trunkNumber: true },
    orderBy: { trunkNumber: 'asc' },
  });
  if (regs.length !== selectedIds.length) {
    throw new HttpError(400, 'All selected athletes must be confirmed, paid, and have trunk numbers in this category.');
  }

  const rawLimit = body.selectionLimit ?? 1;
  const parsedLimit = Number(rawLimit);
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit >= regs.length) {
    throw new HttpError(400, `Picks per judge must be a whole number between 1 and ${regs.length - 1}.`);
  }

  const existingCount = await tx.liveHeat.count({
    where: {
      competitionId: competition.id,
      categoryId,
      groupId,
      heatType: 'COMPARISON',
      status: { not: LIVE_HEAT_STATUS.CANCELLED },
    },
  });
  const comparisonNumber = existingCount + 1;
  const catLabel = `${category.name}${group ? ` (${group.name})` : ''}`;
  const trunkSummary = regs.map((r) => `#${r.trunkNumber}`).join(' vs ');

  return {
    categoryId,
    groupId,
    parentHeatId: null,
    isTiebreak: true,
    heatType: 'COMPARISON',
    label: `${catLabel} · Comparison ${comparisonNumber} · ${trunkSummary}`,
    selectionLimit: parsedLimit,
    participantIds: regs.map((r) => r.id),
    titles: [],
  };
}

export async function closeHeat(heatId, admin = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const heat = await prisma.liveHeat.findUnique({ where: { id: heatId } });
    if (!heat) throw new HttpError(404, 'Heat not found.');
    if (heat.status !== LIVE_HEAT_STATUS.OPEN) throw new HttpError(400, 'This heat is not open.');
    const count = await prisma.liveHeatSubmission.count({ where: { heatId } });
    if (count === 0) {
      throw new HttpError(400, 'No judge has submitted this form yet. Wait for at least one submission or cancel the form.');
    }
    const closedAt = new Date();
    const updated = await prisma.liveHeat.updateMany({
      where: { id: heatId, status: LIVE_HEAT_STATUS.OPEN },
      data: { status: LIVE_HEAT_STATUS.CLOSED, closedAt },
    });
    if (updated.count === 0) throw new HttpError(409, 'Heat was already closed.');
    await recordLiveHeatAudit(prisma, {
      heatId: heat.id,
      competitionId: heat.competitionId,
      categoryId: heat.categoryId || null,
      admin,
      action: 'CLOSE',
      oldValues: { status: LIVE_HEAT_STATUS.OPEN },
      newValues: { status: LIVE_HEAT_STATUS.CLOSED, closedAt: closedAt.toISOString(), submissionCount: count },
    });
    return { heatId, status: LIVE_HEAT_STATUS.CLOSED };
  });
}

export async function reopenHeat(heatId, admin = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const heat = await prisma.liveHeat.findUnique({ where: { id: heatId } });
    if (!heat) throw new HttpError(404, 'Heat not found.');
    if (heat.status !== LIVE_HEAT_STATUS.CLOSED) {
      throw new HttpError(400, 'Only a closed round can be reopened.');
    }

    return prisma.$transaction(async (tx) => {
      try {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('live:global'))`;
      } catch {
        /* ignore when not supported */
      }
      await assertNoOpenHeat(tx);

      // Reopening Ranking is blocked once the Title round has started in this category
      if (heat.round === 2 && !heat.isTiebreak && heat.categoryId) {
        const titleStarted = await tx.liveHeat.findFirst({
          where: {
            competitionId: heat.competitionId,
            categoryId: heat.categoryId,
            groupId: heat.groupId || null,
            round: 3,
            isTiebreak: false,
            status: { not: LIVE_HEAT_STATUS.CANCELLED },
          },
          select: { id: true },
        });
        if (titleStarted) {
          throw new HttpError(400, 'Cannot reopen Ranking after the Title round has started in this category.');
        }
      }

      const updated = await tx.liveHeat.updateMany({
        where: { id: heatId, status: LIVE_HEAT_STATUS.CLOSED },
        data: { status: LIVE_HEAT_STATUS.OPEN, closedAt: null },
      });
      if (updated.count === 0) throw new HttpError(409, 'Heat is no longer closed.');

      await recordLiveHeatAudit(tx, {
        heatId: heat.id,
        competitionId: heat.competitionId,
        categoryId: heat.categoryId || null,
        admin,
        action: 'REOPEN',
        oldValues: { status: LIVE_HEAT_STATUS.CLOSED, closedAt: toIso(heat.closedAt) },
        newValues: { status: LIVE_HEAT_STATUS.OPEN, closedAt: null },
      });

      return { heatId, status: LIVE_HEAT_STATUS.OPEN };
    });
  });
}

export async function cancelHeat(heatId, admin = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const heat = await prisma.liveHeat.findUnique({ where: { id: heatId } });
    if (!heat) throw new HttpError(404, 'Heat not found.');
    if (heat.status !== LIVE_HEAT_STATUS.OPEN) throw new HttpError(400, 'Only an open heat can be cancelled.');
    const closedAt = new Date();
    await prisma.liveHeat.update({
      where: { id: heatId },
      data: { status: LIVE_HEAT_STATUS.CANCELLED, closedAt },
    });
    await recordLiveHeatAudit(prisma, {
      heatId: heat.id,
      competitionId: heat.competitionId,
      categoryId: heat.categoryId || null,
      admin,
      action: 'CANCEL',
      oldValues: { status: LIVE_HEAT_STATUS.OPEN },
      newValues: { status: LIVE_HEAT_STATUS.CANCELLED, closedAt: closedAt.toISOString() },
    });
    return { heatId, status: LIVE_HEAT_STATUS.CANCELLED };
  });
}

export async function unlockJudgeSubmission(heatId, judgeId) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const heat = await prisma.liveHeat.findUnique({ where: { id: heatId } });
    if (!heat) throw new HttpError(404, 'Heat not found.');
    if (heat.status !== LIVE_HEAT_STATUS.OPEN) {
      throw new HttpError(400, 'A judge sheet can only be reopened while the heat is open.');
    }
    const result = await prisma.liveHeatSubmission.deleteMany({ where: { heatId, judgeId } });
    return { heatId, judgeId, reopened: result.count > 0 };
  });
}

// ---------------------------------------------------------------------------
// Admin: qualifiers, titles, reset
// ---------------------------------------------------------------------------

export async function setRound1Advancements(competitionId, body = {}, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const root = await tx.liveHeat.findUnique({ where: { id: body.heatId } });
      if (!root || root.competitionId !== competitionId || ![1, 2].includes(root.round) || root.isTiebreak || ![LIVE_HEAT_STATUS.OPEN, LIVE_HEAT_STATUS.CLOSED].includes(root.status)) {
        throw new HttpError(400, 'Start a judging round before deciding who advances.');
      }
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.round1Advancements);
      if (body.reset === true) {
        const nextAdv = { ...previous };
        delete nextAdv[root.id];
        await tx.liveCompetitionState.update({
          where: { id: state.id },
          data: {
            round1Advancements: nextAdv,
            decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'RESET_ADVANCEMENT', heatId: root.id, before: previous[root.id] || [], after: null }],
          },
        });
        await recordLiveHeatAudit(tx, {
          heatId: root.id,
          competitionId,
          categoryId: root.categoryId || null,
          admin: adminObj,
          action: 'RESET_ADVANCEMENT',
          oldValues: { advancementIds: previous[root.id] || [] },
          newValues: { advancementIds: null, mode: 'AUTO' },
        });
        return { heatId: root.id, advancementIds: [], decisionSaved: false };
      }

      const ids = [...new Set(asIdArray(body.registrationIds))];
      const allowed = new Set(asIdArray(root.participantIds));
      if (ids.some((id) => !allowed.has(id))) throw new HttpError(400, 'Choose only participants who competed in this form.');
      const regs = await tx.registration.findMany({ where: { id: { in: ids }, competitionId, ...VERIFIED_ELIGIBLE_WHERE, trunkNumber: { not: null } }, select: { id: true } });
      if (regs.length !== ids.length) throw new HttpError(400, 'One or more selected participants are not verified or eligible.');
      await tx.liveCompetitionState.update({ where: { id: state.id }, data: {
        round1Advancements: { ...previous, [root.id]: ids },
        decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'ROUND_ADVANCEMENT', heatId: root.id, before: previous[root.id] || [], after: ids }],
      } });
      const savedAt = new Date().toISOString();
      await recordLiveHeatAudit(tx, {
        heatId: root.id,
        competitionId,
        categoryId: root.categoryId || null,
        admin: adminObj,
        action: 'ROUND_ADVANCEMENT',
        oldValues: { advancementIds: previous[root.id] || [] },
        newValues: { advancementIds: ids, mode: 'MANUAL', savedAt },
      });
      return { heatId: root.id, advancementIds: ids, decisionSaved: true, savedAt };
    });
  });
}

export async function setRound1Qualifiers(competitionId, body = {}, adminId = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
    const competition = await loadCompetition(tx, competitionId);
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId : '';
    const category = competition.categories.find((c) => c.id === categoryId);
    if (!category) throw new HttpError(400, 'Choose a valid category.');
    const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
    if (groupId && !category.groups.some((g) => g.id === groupId)) {
      throw new HttpError(400, 'Selected group does not belong to this category.');
    }
    const ids = [...new Set(asIdArray(body.registrationIds))];
    if (ids.length) {
      const regs = await tx.registration.findMany({
        where: { id: { in: ids }, competitionId, categoryId, ...VERIFIED_ELIGIBLE_WHERE },
        select: { id: true, trunkNumber: true },
      });
      if (regs.length !== ids.length) throw new HttpError(400, 'One or more selected participants are not verified or were not found.');
      if (regs.some((r) => r.trunkNumber == null)) throw new HttpError(400, 'Top performers need trunk numbers.');
    }
    const state = await getOrCreateState(tx, competitionId);
    const qualifiers = { ...asObject(state.round1Qualifiers) };
    const key = divisionKeyOf(categoryId, groupId);
    if (ids.length) qualifiers[key] = ids;
    else delete qualifiers[key];
    await tx.liveCompetitionState.update({
      where: { id: state.id },
      data: { round1Qualifiers: qualifiers, decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'TOP_PERFORMER', divisionKey: key, before: asIdArray(asObject(state.round1Qualifiers)[key]), after: ids }] },
    });
    return { divisionKey: key, qualifierIds: ids };
    });
  });
}

export async function setCategoryPlacements(competitionId, body = {}, adminId = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const category = await tx.competitionCategory.findUnique({ where: { id: body.categoryId } });
      if (!category || category.competitionId !== competitionId) throw new HttpError(400, 'Choose a category in this competition.');
      const groupId = body.groupId || null;
      if (groupId && !(await tx.categoryGroup.findFirst({ where: { id: groupId, categoryId: category.id } }))) throw new HttpError(400, 'Choose a group in this category.');
      const rawIds = body.registrationIds;
      if (!Array.isArray(rawIds) || rawIds.some((id, index) => typeof id !== 'string' || !id || (index > 0 && !rawIds[index - 1]))) {
        throw new HttpError(400, 'Choose category places in order, starting with 1st place.');
      }
      const ids = asIdArray(rawIds);
      if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Choose a different participant for each place.');
      const current = await tx.registration.findMany({ where: { id: { in: ids }, competitionId, categoryId: category.id, ...VERIFIED_ELIGIBLE_WHERE, trunkNumber: { not: null } }, select: { id: true } });
      if (current.length !== ids.length) throw new HttpError(400, 'A selected participant is not verified or eligible in this category.');
      const state = await getOrCreateState(tx, competitionId);
      const key = divisionKeyOf(category.id, groupId);
      const previous = asObject(state.categoryPlacements);
      const next = { ...previous };
      if (ids.length) next[key] = ids;
      else delete next[key];
      const qualifiers = { ...asObject(state.round1Qualifiers) };
      if (ids.length > 0 && !asIdArray(qualifiers[key]).length) {
        qualifiers[key] = [ids[0]];
      }
      await tx.liveCompetitionState.update({ where: { id: state.id }, data: {
        categoryPlacements: next,
        round1Qualifiers: qualifiers,
        decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'CATEGORY_PLACEMENTS', divisionKey: key, before: previous[key] || [], after: ids }],
      } });
      return { divisionKey: key, placementIds: ids };
    });
  });
}

export async function setAdminVoteTotals(competitionId, body = {}, adminId = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      await assertNoOpenHeat(tx, competitionId);
      const heat = await tx.liveHeat.findUnique({ where: { id: body.heatId } });
      if (!heat || heat.competitionId !== competitionId || ![1, 3].includes(heat.round) || heat.isTiebreak || heat.status !== LIVE_HEAT_STATUS.CLOSED) throw new HttpError(400, 'Close a Round 1 or title form before adjusting vote totals.');
      const note = String(body.reason || '').trim() || 'Admin adjustment';
      if (note.length > 200) throw new HttpError(400, 'Adjustment note must be 200 characters or fewer.');
      const totals = asObject(body.totals);
      const ids = new Set(asIdArray(heat.participantIds));
      if (Object.entries(totals).some(([id, value]) => !ids.has(id) || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 999)) throw new HttpError(400, 'Each adjusted vote total must be a whole number from 0 to 999 for a participant on this form.');
      const clean = Object.fromEntries(Object.entries(totals).map(([id, value]) => [id, Number(value)]));
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.voteOverrides);
      const titleKey = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
      const nextHeatOverride = titleKey
        ? { ...(asObject(previous[heat.id])), [titleKey]: clean }
        : clean;
      await tx.liveCompetitionState.update({ where: { id: state.id }, data: {
        voteOverrides: { ...previous, [heat.id]: nextHeatOverride },
        decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'VOTE_TOTAL_OVERRIDE', reason: note, heatId: heat.id, title: titleKey, before: previous[heat.id] || {}, after: nextHeatOverride }],
      } });
      return { heatId: heat.id, totals: clean };
    });
  });
}

export async function setAdminRanking(competitionId, body = {}, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      await assertNoOpenHeat(tx);
      const heat = await tx.liveHeat.findUnique({
        where: { id: body.heatId },
        include: { submissions: true },
      });
      if (!heat || heat.competitionId !== competitionId || heat.round !== 2 || heat.isTiebreak || heat.status !== LIVE_HEAT_STATUS.CLOSED) {
        throw new HttpError(400, 'Close the Ranking round form first.');
      }
      const ids = asIdArray(body.orderedIds);
      const participants = asIdArray(heat.participantIds);
      if (ids.length !== participants.length || new Set(ids).size !== ids.length || ids.some((id) => !participants.includes(id))) {
        throw new HttpError(400, 'Rank every Ranking participant exactly once.');
      }
      const note = String(body.reason || '').trim();
      if (note.length > 200) throw new HttpError(400, 'Ranking note must be 200 characters or fewer.');

      // Full admin control: any athlete can move to any position with a required reason
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const nextSaves = { ...asObject(previous.__rankingSaves) };
      delete nextSaves[heat.id]; // Mark unsaved until admin presses Save results
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: { ...previous, [heat.id]: ids, __rankingSaves: nextSaves },
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            { at: new Date().toISOString(), adminId, action: 'RANKING_ORDER_OVERRIDE', reason: note, heatId: heat.id, before: previous[heat.id] || [], after: ids },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId: heat.id,
        competitionId,
        categoryId: heat.categoryId || null,
        admin: adminObj,
        action: 'RANKING_ORDER_OVERRIDE',
        oldValues: { orderedIds: previous[heat.id] || [] },
        newValues: { orderedIds: ids, reason: note },
      });
      return { heatId: heat.id, orderedIds: ids };
    });
  });
}

export async function saveRankingResults(competitionId, heatId, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const heat = await tx.liveHeat.findUnique({ where: { id: heatId } });
      if (!heat || heat.competitionId !== competitionId || heat.round !== 2 || heat.isTiebreak || heat.status !== LIVE_HEAT_STATUS.CLOSED) {
        throw new HttpError(400, 'Close the Ranking round before saving results.');
      }
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const savedAt = new Date().toISOString();
      const nextSaves = { ...asObject(previous.__rankingSaves), [heatId]: { savedAt, adminId } };
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: { ...previous, __rankingSaves: nextSaves },
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            { at: savedAt, adminId, action: 'RANKING_SAVED', heatId },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId,
        competitionId,
        categoryId: heat.categoryId || null,
        admin: adminObj,
        action: 'RANKING_SAVED',
        oldValues: { rankingSaved: Boolean(asObject(previous.__rankingSaves)[heatId]) },
        newValues: { savedAt, adminId },
      });
      return { heatId, rankingSaved: true, rankingSavedAt: savedAt };
    });
  });
}

export async function confirmCategoryWinner(competitionId, body = {}, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId : '';
    const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
    const registrationId = typeof body.registrationId === 'string' ? body.registrationId : '';
    const sourceHeatId = typeof body.sourceHeatId === 'string' ? body.sourceHeatId : null;
    const sourceSavedAt = typeof body.sourceSavedAt === 'string' ? body.sourceSavedAt : null;
    const sourceOrderHash = typeof body.sourceOrderHash === 'string' ? body.sourceOrderHash : null;

    if (!categoryId || !registrationId) {
      throw new HttpError(400, 'Choose a category and a winner to confirm.');
    }

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const reg = await tx.registration.findFirst({
        where: { id: registrationId, competitionId, categoryId },
        select: { id: true, participantName: true, trunkNumber: true },
      });
      if (!reg) {
        throw new HttpError(404, 'Selected athlete was not found in this category.');
      }

      const key = divisionKeyOf(categoryId, groupId);
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const prevWinners = asObject(previous.__categoryWinners);
      const confirmedAt = new Date().toISOString();
      const entry = {
        registrationId,
        confirmedAt,
        adminId,
        sourceHeatId,
        sourceSavedAt,
        sourceOrderHash,
      };
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: {
            ...previous,
            __categoryWinners: { ...prevWinners, [key]: entry },
          },
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            {
              at: confirmedAt,
              adminId,
              action: 'CATEGORY_WINNER_CONFIRMED',
              categoryId,
              groupId,
              before: prevWinners[key] || null,
              after: entry,
            },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId: sourceHeatId,
        competitionId,
        categoryId,
        admin: adminObj,
        action: 'CATEGORY_WINNER_CONFIRMED',
        oldValues: { winner: prevWinners[key] || null },
        newValues: { ...entry, trunkNumber: reg.trunkNumber, participantName: reg.participantName },
      });
      return {
        categoryWinner: {
          ...entry,
          participant: reg,
        },
      };
    });
  });
}

export async function confirmOverallChampion(competitionId, body = {}, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const registrationId = typeof body.registrationId === 'string' ? body.registrationId : '';
    const sourceHeatId = typeof body.sourceHeatId === 'string' ? body.sourceHeatId : null;
    const sourceSavedAt = typeof body.sourceSavedAt === 'string' ? body.sourceSavedAt : null;
    const sourceOrderHash = typeof body.sourceOrderHash === 'string' ? body.sourceOrderHash : null;

    if (!registrationId) {
      throw new HttpError(400, 'Choose an athlete to confirm as Overall Champion.');
    }

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const reg = await tx.registration.findFirst({
        where: { id: registrationId, competitionId },
        select: { id: true, participantName: true, trunkNumber: true },
      });
      if (!reg) throw new HttpError(404, 'Selected athlete was not found in this competition.');

      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const prevChamp = previous.__overallChampion || null;
      const confirmedAt = new Date().toISOString();
      const entry = {
        registrationId,
        confirmedAt,
        adminId,
        sourceHeatId,
        sourceSavedAt,
        sourceOrderHash,
      };
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: { ...previous, __overallChampion: entry },
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            { at: confirmedAt, adminId, action: 'OVERALL_CHAMPION_CONFIRMED', before: prevChamp, after: entry },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId: sourceHeatId,
        competitionId,
        categoryId: null,
        admin: adminObj,
        action: 'OVERALL_CHAMPION_CONFIRMED',
        oldValues: { overallChampion: prevChamp },
        newValues: { ...entry, trunkNumber: reg.trunkNumber, participantName: reg.participantName },
      });
      return { overallChampion: { ...entry, participant: reg } };
    });
  });
}

export async function undoOverallChampion(competitionId, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const before = previous.__overallChampion || null;
      const nextOverrides = { ...previous };
      delete nextOverrides.__overallChampion;
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: nextOverrides,
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            { at: new Date().toISOString(), adminId, action: 'OVERALL_CHAMPION_UNDONE', before, after: null },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId: before?.sourceHeatId || null,
        competitionId,
        categoryId: null,
        admin: adminObj,
        action: 'OVERALL_CHAMPION_UNDONE',
        oldValues: { overallChampion: before },
        newValues: { undone: true },
      });
      return { undone: true };
    });
  });
}

export async function undoCategoryWinner(competitionId, categoryId, groupId = null, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const key = divisionKeyOf(categoryId, groupId || null);
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const prevWinners = { ...asObject(previous.__categoryWinners) };
      const before = prevWinners[key] || prevWinners[categoryId] || null;
      delete prevWinners[key];
      delete prevWinners[categoryId];
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: { ...previous, __categoryWinners: prevWinners },
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            {
              at: new Date().toISOString(),
              adminId,
              action: 'CATEGORY_WINNER_UNDONE',
              categoryId,
              groupId: groupId || null,
              before,
              after: null,
            },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId: before?.sourceHeatId || null,
        competitionId,
        categoryId,
        admin: adminObj,
        action: 'CATEGORY_WINNER_UNDONE',
        oldValues: { winner: before },
        newValues: { undone: true },
      });
      return { undone: true };
    });
  });
}

export async function resetRankingOverrides(competitionId, heatId, admin = null) {
  const adminId = typeof admin === 'string' ? admin : admin?.id || null;
  const adminObj = typeof admin === 'object' && admin ? admin : { id: adminId };
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
      const heat = await tx.liveHeat.findUnique({ where: { id: heatId } });
      if (!heat || heat.competitionId !== competitionId || heat.round !== 2) {
        throw new HttpError(404, 'Ranking round not found.');
      }
      const state = await getOrCreateState(tx, competitionId);
      const previous = asObject(state.rankingOverrides);
      const nextOverrides = { ...previous };
      const nextSaves = { ...asObject(previous.__rankingSaves) };
      const before = previous[heatId] || [];
      delete nextOverrides[heatId];
      delete nextSaves[heatId];
      nextOverrides.__rankingSaves = nextSaves;
      await tx.liveCompetitionState.update({
        where: { id: state.id },
        data: {
          rankingOverrides: nextOverrides,
          decisionLog: [
            ...(Array.isArray(state.decisionLog) ? state.decisionLog : []),
            { at: new Date().toISOString(), adminId, action: 'RESET_TO_TOTALS', heatId, before, after: null },
          ],
        },
      });
      await recordLiveHeatAudit(tx, {
        heatId,
        competitionId,
        categoryId: heat.categoryId || null,
        admin: adminObj,
        action: 'RESET_TO_TOTALS',
        oldValues: { orderedIds: before },
        newValues: { reset: true },
      });
      return { heatId, reset: true };
    });
  });
}

export async function setTitleAwards(competitionId, body = {}, adminId = null) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${competitionId}`}))`;
    await loadCompetition(tx, competitionId);
    const raw = Array.isArray(body.awards) ? body.awards : [];
    const seen = new Set();
    const awards = [];
    for (const item of raw) {
      const title = typeof item?.title === 'string' ? item.title.trim().replace(/\s+/g, ' ') : '';
      const registrationId = typeof item?.registrationId === 'string' ? item.registrationId : '';
      const categoryId = typeof item?.categoryId === 'string' && item.categoryId ? item.categoryId : null;
      const groupId = typeof item?.groupId === 'string' && item.groupId ? item.groupId : null;
      if (!title && !registrationId) continue;
      if (!title) throw new HttpError(400, 'Every award needs a title.');
      if (title.length > 80) throw new HttpError(400, `Title "${title.slice(0, 30)}…" is too long.`);
      if (!registrationId) throw new HttpError(400, `Choose the winner for "${title}".`);
      const key = `${categoryId || 'OVERALL'}:${groupId || ''}:${title.toLowerCase()}`;
      if (seen.has(key)) throw new HttpError(400, `"${title}" is listed twice. Each title can be awarded once per scope.`);
      seen.add(key);
      awards.push({
        title,
        registrationId,
        categoryId,
        groupId,
        excludeFromFutureTitles: item.excludeFromFutureTitles !== false,
      });
    }
    if (awards.length) {
      const regs = await tx.registration.findMany({
        where: { id: { in: awards.map((a) => a.registrationId) }, competitionId, ...VERIFIED_ELIGIBLE_WHERE, trunkNumber: { not: null } },
        select: { id: true },
      });
      const found = new Set(regs.map((r) => r.id));
      const bad = awards.find((a) => !found.has(a.registrationId));
      if (bad) throw new HttpError(400, `Winner for "${bad.title}" is not a verified participant with a trunk number.`);
    }
    const state = await getOrCreateState(tx, competitionId);
    await tx.liveCompetitionState.update({ where: { id: state.id }, data: { titleAwards: awards, decisionLog: [...(Array.isArray(state.decisionLog) ? state.decisionLog : []), { at: new Date().toISOString(), adminId, action: 'TITLE_AWARDS', before: state.titleAwards, after: awards }] } });
    return { awards };
    });
  });
}

export async function resetLiveScoring(competitionId) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    await loadCompetition(prisma, competitionId);
    await prisma.$transaction([
      prisma.liveHeat.deleteMany({ where: { competitionId } }),
      prisma.liveCompetitionState.deleteMany({ where: { competitionId } }),
    ]);
    return { reset: true };
  });
}

// ---------------------------------------------------------------------------
// Judge portal (token based, trunk numbers only)
// ---------------------------------------------------------------------------

export async function resolveJudgeToken(prisma, token, requestedCompetitionId = null) {
  if (!token || typeof token !== 'string' || token.length < 10 || token.length > 100) {
    throw new HttpError(404, 'Invalid judge link.');
  }

  // 1. Primary lookup: Judge.accessToken (one permanent link per judge).
  const judge = await prisma.judge.findUnique({
    where: { accessToken: token },
    include: {
      assignments: {
        include: {
          competition: {
            select: { id: true, name: true, venue: true, eventDate: true, isCompleted: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (judge) {
    if (!judge.isActive) {
      throw new HttpError(403, 'Your judge profile is inactive. Please contact the admin.');
    }

    const assignedAll = (judge.assignments || [])
      .filter((a) => a.competition)
      .map((a) => a.competition);
    const activeAssigned = assignedAll.filter((c) => !c.isCompleted);

    if (requestedCompetitionId) {
      const match = assignedAll.find((c) => c.id === requestedCompetitionId);
      if (!match) {
        throw new HttpError(403, 'You are not assigned to this competition.');
      }
      if (match.isCompleted) {
        throw new HttpError(403, 'This competition is completed. Scoring is closed.');
      }
      return {
        judge: { id: judge.id, name: judge.name, isActive: judge.isActive },
        judgeId: judge.id,
        competitionId: match.id,
        competition: match,
        competitions: activeAssigned,
        isLegacy: false,
      };
    }

    return {
      judge: { id: judge.id, name: judge.name, isActive: judge.isActive },
      judgeId: judge.id,
      competitionId: activeAssigned.length === 1 ? activeAssigned[0].id : null,
      competition: activeAssigned.length === 1 ? activeAssigned[0] : null,
      competitions: activeAssigned,
      isLegacy: false,
    };
  }

  // 2. Fallback lookup: legacy CompetitionJudge.accessToken (works ONLY while still assigned).
  const assignment = await prisma.competitionJudge.findUnique({
    where: { accessToken: token },
    include: {
      judge: { select: { id: true, name: true, isActive: true } },
      competition: { select: { id: true, name: true, venue: true, eventDate: true, isCompleted: true } },
    },
  });
  if (!assignment || !assignment.judge) {
    throw new HttpError(404, 'This judge link is not valid any more. Please ask the admin for your new link.');
  }
  if (requestedCompetitionId && requestedCompetitionId !== assignment.competitionId) {
    throw new HttpError(403, 'You are not assigned to this competition.');
  }
  if (assignment.competition?.isCompleted) {
    throw new HttpError(403, 'This competition is completed. Scoring is closed.');
  }
  if (!assignment.judge.isActive) {
    throw new HttpError(403, 'Your judge profile is inactive. Please contact the admin.');
  }
  return {
    judge: assignment.judge,
    judgeId: assignment.judgeId,
    competitionId: assignment.competitionId,
    competition: assignment.competition,
    competitions: [assignment.competition],
    isLegacy: true,
  };
}

export async function getJudgeScoringState(token) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    // Server decides what the judge sees — never accept a competitionId from the client.
    const resolved = await resolveJudgeToken(prisma, token, null);
    const assignedComps = resolved.competitions || [];
    const compIds = assignedComps.map((c) => c.id);

    const openHeat = compIds.length
      ? await prisma.liveHeat.findFirst({
          where: {
            competitionId: { in: compIds },
            status: LIVE_HEAT_STATUS.OPEN,
            heatType: { not: 'COMPARISON' },
            competition: { isCompleted: false },
          },
          include: {
            competition: { select: { id: true, name: true, venue: true, eventDate: true } },
          },
          orderBy: { openedAt: 'desc' },
        })
      : null;

    if (!openHeat) {
      return {
        screen: 'WAITING',
        judge: { name: resolved.judge.name },
        competition: null,
        heat: null,
        mySubmission: null,
        serverTime: new Date().toISOString(),
      };
    }

    const [submission, regs] = await Promise.all([
      prisma.liveHeatSubmission.findUnique({
        where: { heatId_judgeId: { heatId: openHeat.id, judgeId: resolved.judgeId } },
      }),
      prisma.registration.findMany({
        where: { id: { in: asIdArray(openHeat.participantIds) } },
        select: { id: true, trunkNumber: true },
      }),
    ]);
    const participants = regs
      .map((r) => ({ id: r.id, trunkNumber: r.trunkNumber }))
      .sort(compareTrunk);

    let categoryName = 'Finals';
    if (openHeat.categoryId) {
      const cat = await prisma.competitionCategory.findUnique({
        where: { id: openHeat.categoryId },
        select: { name: true },
      });
      categoryName = cat?.name || 'Finals';
    }

    return {
      screen: submission ? 'SUBMITTED' : 'FORM',
      judge: { name: resolved.judge.name },
      competition: {
        id: openHeat.competition.id,
        name: openHeat.competition.name,
        venue: openHeat.competition.venue || null,
        eventDate: toIso(openHeat.competition.eventDate),
      },
      heat: {
        id: openHeat.id,
        round: openHeat.round,
        heatType: openHeat.heatType || 'MAIN',
        roundName: openHeat.heatType === 'COMPARISON'
          ? (openHeat.label?.split(' · ')?.[1] || 'Comparison')
          : openHeat.isTiebreak && openHeat.round === 1
            ? `${openHeat.label?.split(' · ')?.[1] || 'Elimination'} · Tie-break`
            : openHeat.isTiebreak && openHeat.round === 2
              ? 'Ranking · Tie-break'
              : roundDisplayName(openHeat.round),
        label: openHeat.label,
        categoryName,
        isTiebreak: openHeat.isTiebreak,
        selectionLimit: openHeat.selectionLimit,
        titles: Array.isArray(openHeat.titles) ? openHeat.titles : [],
        participants,
      },
      mySubmission: submission
        ? { submittedAt: toIso(submission.submittedAt), payload: submission.payload }
        : null,
      serverTime: new Date().toISOString(),
    };
  });
}

export function validateSubmissionPayload(heat, payload) {
  const allowed = new Set(asIdArray(heat.participantIds));
  const body = asObject(payload);

  if (heat.round === 1) {
    const selected = [...new Set(asIdArray(body.selected))];
    if (selected.some((id) => !allowed.has(id))) throw new HttpError(400, 'Invalid participant in your selection.');
    if (heat.selectionLimit) {
      if (selected.length !== heat.selectionLimit) {
        throw new HttpError(400, `Select exactly ${heat.selectionLimit} participant(s) before submitting (${selected.length} selected).`);
      }
    } else if (selected.length === 0) {
      throw new HttpError(400, 'Mark at least one trunk number with X before submitting.');
    }
    return { selected };
  }

  if (heat.round === 2) {
    const ranks = asObject(body.ranks);
    const ids = [...allowed];
    const used = new Set();
    const clean = {};
    for (const id of ids) {
      const rank = Number(ranks[id]);
      if (!Number.isInteger(rank) || rank < 1 || rank > ids.length) {
        throw new HttpError(400, `Give every trunk number a score from 1 to ${ids.length}.`);
      }
      if (used.has(rank)) throw new HttpError(400, `Score ${rank} is used twice. Every score must be unique.`);
      used.add(rank);
      clean[id] = rank;
    }
    if (Object.keys(ranks).some((id) => !allowed.has(id))) {
      throw new HttpError(400, 'Invalid participant in your ranking.');
    }
    return { ranks: clean };
  }

  const titles = Array.isArray(heat.titles) ? heat.titles : [];
  const chosen = asObject(body.titles);
  const clean = {};
  const usedPlacingRegs = new Set();
  for (const title of titles) {
    const regId = chosen[title];
    if (typeof regId !== 'string' || !regId) {
      throw new HttpError(400, `Pick 1 athlete for "${title}" before submitting.`);
    }
    if (!allowed.has(regId)) {
      throw new HttpError(400, `Invalid trunk number chosen for "${title}".`);
    }
    if (isPlacingTitle(title)) {
      if (usedPlacingRegs.has(regId)) {
        throw new HttpError(400, 'Each athlete can hold only one placing title.');
      }
      usedPlacingRegs.add(regId);
    }
    clean[title] = regId;
  }
  return { titles: clean };
}

export async function submitJudgeScores(token, body = {}) {
  return withMigrationHint(async () => {
    const prisma = getPrismaClient();
    const assignment = await resolveJudgeToken(prisma, token, null);
    const assignedIds = new Set((assignment.competitions || []).map((c) => c.id));
    const heatId = typeof body.heatId === 'string' ? body.heatId : '';

    return prisma.$transaction(async (tx) => {
      try {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('live:global'))`;
      } catch {
        /* ignore when not supported */
      }
      const heat = await tx.liveHeat.findUnique({
        where: { id: heatId },
        include: { competition: { select: { id: true, isCompleted: true } } },
      });
      if (!heat || !assignedIds.has(heat.competitionId)) {
        throw new HttpError(404, 'This form is no longer available.');
      }
      if (heat.competition?.isCompleted) {
        throw new HttpError(403, 'This competition has already ended.');
      }
      if (heat.status !== LIVE_HEAT_STATUS.OPEN) {
        throw new HttpError(409, 'This form has been closed by the admin. Your sheet was not accepted.');
      }
      const payload = validateSubmissionPayload(heat, body.payload);
      const already = await tx.liveHeatSubmission.findUnique({
        where: { heatId_judgeId: { heatId, judgeId: assignment.judgeId } },
        select: { id: true },
      });
      if (already) {
        throw new HttpError(409, 'You have already submitted this form. Ask the admin to reopen your sheet if you need to correct it.');
      }
      try {
        await tx.liveHeatSubmission.create({
          data: { heatId, judgeId: assignment.judgeId, payload },
        });
      } catch (err) {
        if (err?.code === 'P2002') {
          throw new HttpError(409, 'You have already submitted this form. Ask the admin to reopen your sheet if you need to correct it.');
        }
        throw err;
      }

      const [panel, subs] = await Promise.all([
        getCompetitionPanel(heat.competitionId, tx),
        tx.liveHeatSubmission.findMany({ where: { heatId }, select: { judgeId: true } }),
      ]);
      const autoClosed = shouldAutoCloseHeat(
        subs.map((s) => s.judgeId),
        panel.map((j) => j.id)
      );
      if (autoClosed) {
        await tx.liveHeat.updateMany({
          where: { id: heatId, status: LIVE_HEAT_STATUS.OPEN },
          data: { status: LIVE_HEAT_STATUS.CLOSED, closedAt: new Date() },
        });
      }
      return { submitted: true, autoClosed };
    });
  });
}
