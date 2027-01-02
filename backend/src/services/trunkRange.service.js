import { getPrismaClient } from '../config/prisma.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import { HttpError } from '../utils/httpError.js';
import { queryRankedParticipantSearch } from './adminSearch.service.js';
import { categoryMatchesGender, categoryMatchesMeasurements } from './categoryRules.js';
import { CONFIRMED_PAID_WHERE } from './paymentSettlement.service.js';

export const TRUNK_NUMBER_MIN = 1;
export const TRUNK_NUMBER_MAX = 99999;
const GLOBAL_TRUNK_RANGE_LOCK_KEY = 'gold-body-zone:trunk-ranges';

export function assertTrunkInCategoryRange(category, number) {
  if (category?.trunkStart == null || category?.trunkEnd == null) {
    throw new HttpError(400, `Set a trunk number range for ${category?.name || 'this category'} before assigning a number.`);
  }
  if (number < category.trunkStart || number > category.trunkEnd) {
    throw new HttpError(400, `Trunk number for ${category.name} must be between ${category.trunkStart} and ${category.trunkEnd}.`);
  }
}

export function formatRange(start, end) {
  return `${start}-${end}`;
}

export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart <= bEnd && aEnd >= bStart;
}

export function parseOptionalTrunkRange(input, label) {
  const rawStart = input?.start ?? input?.trunkStart;
  const rawEnd = input?.end ?? input?.trunkEnd;
  const startEmpty = rawStart === undefined || rawStart === null || String(rawStart).trim() === '';
  const endEmpty = rawEnd === undefined || rawEnd === null || String(rawEnd).trim() === '';

  if (startEmpty && endEmpty) {
    return { start: null, end: null };
  }
  if (startEmpty || endEmpty) {
    throw new HttpError(400, `${label}: enter both From and To values, or leave both empty.`);
  }

  const startStr = String(rawStart).trim();
  const endStr = String(rawEnd).trim();
  if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
    throw new HttpError(400, `${label}: enter whole numbers only (minimum ${TRUNK_NUMBER_MIN}).`);
  }

  const start = Number(startStr);
  const end = Number(endStr);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < TRUNK_NUMBER_MIN || end < TRUNK_NUMBER_MIN) {
    throw new HttpError(400, `${label}: minimum trunk number is ${TRUNK_NUMBER_MIN}.`);
  }
  if (end > TRUNK_NUMBER_MAX) {
    throw new HttpError(400, `${label}: maximum trunk number is ${TRUNK_NUMBER_MAX}.`);
  }
  if (start > end) {
    throw new HttpError(400, `${label}: From (${start}) cannot be greater than To (${end}).`);
  }

  return { start, end };
}

/**
 * Checks whether judging or live scoring has started for a competition.
 * Throws 409 Conflict if any active/existing judging session or non-cancelled
 * live heat exists.
 */
export async function assertJudgingNotStarted(tx, competitionId, competitionName = 'this competition') {
  const [judgingSession, liveHeat] = await Promise.all([
    tx.judgingSession.findFirst({
      where: {
        competitionId,
        revokedAt: null,
      },
      select: { id: true },
    }),
    tx.liveHeat.findFirst({
      where: {
        competitionId,
        status: { not: 'CANCELLED' },
      },
      select: { id: true },
    }),
  ]);

  if (judgingSession || liveHeat) {
    throw new HttpError(
      409,
      `Judging or scoring has already started for ${competitionName}. Edits are blocked.`
    );
  }
}

function formatOrphanList(rows) {
  return rows.map((r) => `${r.participantName} (#${r.trunkNumber})`).join(', ');
}

function buildCompetitionSummary(comp, compPaidCount, catPaidMap, catAssignedMap) {
  const rangeSize =
    comp.trunkStart != null && comp.trunkEnd != null
      ? comp.trunkEnd - comp.trunkStart + 1
      : null;

  let allocatedCount = 0;
  let assignedCount = 0;
  const categories = (comp.categories || []).map((cat) => {
    const catPaidCount = catPaidMap.get(cat.id) || 0;
    const catAssigned = catAssignedMap.get(cat.id) || 0;
    assignedCount += catAssigned;
    const catRangeSize =
      cat.trunkStart != null && cat.trunkEnd != null
        ? cat.trunkEnd - cat.trunkStart + 1
        : null;
    if (catRangeSize !== null) {
      allocatedCount += catRangeSize;
    }
    return {
      id: cat.id,
      name: cat.name,
      categoryType: cat.categoryType,
      gender: cat.gender,
      trunkStart: cat.trunkStart,
      trunkEnd: cat.trunkEnd,
      rangeSize: catRangeSize,
      paidCount: catPaidCount,
      assignedCount: catAssigned,
      freeCount: catRangeSize !== null ? Math.max(0, catRangeSize - catAssigned) : null,
      capacityWarning: catRangeSize !== null && catRangeSize < catPaidCount,
    };
  });

  return {
    id: comp.id,
    slug: comp.slug,
    name: comp.name,
    competitionType: comp.competitionType,
    ageEligibility: comp.ageEligibility || null,
    genderEligibility: comp.genderEligibility || 'ALL',
    registrationFee: comp.registrationFee != null ? Number(comp.registrationFee) : null,
    eventDate: comp.eventDate ? comp.eventDate.toISOString() : null,
    trunkStart: comp.trunkStart,
    trunkEnd: comp.trunkEnd,
    rangeSize,
    allocatedCount,
    assignedCount,
    unallocatedCount: rangeSize !== null ? Math.max(0, rangeSize - allocatedCount) : null,
    paidCount: compPaidCount,
    capacityWarning: rangeSize !== null && rangeSize < compPaidCount,
    categories,
  };
}

/**
 * Lists active competitions (published and not completed) with their categories,
 * current trunk ranges, paid participant counts, assigned counts, and warnings.
 */
export async function listActiveCompetitionTrunkRanges(prismaClient = getPrismaClient()) {
  const competitions = await prismaClient.competition.findMany({
    where: {
      isPublished: true,
      isCompleted: false,
    },
    include: {
      categories: {
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      },
    },
    orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
  });

  if (competitions.length === 0) {
    return { competitions: [] };
  }

  const competitionIds = competitions.map((c) => c.id);
  const [compPaidGroups, catPaidGroups, catAssignedGroups] = await Promise.all([
    prismaClient.registration.groupBy({
      by: ['competitionId'],
      where: { competitionId: { in: competitionIds }, ...CONFIRMED_PAID_WHERE },
      _count: { _all: true },
    }),
    prismaClient.registration.groupBy({
      by: ['categoryId'],
      where: { competitionId: { in: competitionIds }, ...CONFIRMED_PAID_WHERE },
      _count: { _all: true },
    }),
    prismaClient.registration.groupBy({
      by: ['categoryId'],
      where: { competitionId: { in: competitionIds }, trunkNumber: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const compPaidMap = new Map(compPaidGroups.map((g) => [g.competitionId, g._count._all]));
  const catPaidMap = new Map(catPaidGroups.map((g) => [g.categoryId, g._count._all]));
  const catAssignedMap = new Map(catAssignedGroups.map((g) => [g.categoryId, g._count._all]));

  return {
    competitions: competitions.map((comp) =>
      buildCompetitionSummary(comp, compPaidMap.get(comp.id) || 0, catPaidMap, catAssignedMap)
    ),
  };
}

/**
 * Pure validation helper for a competition range and its category ranges against
 * other active competitions.
 */
export function validateCompetitionTrunkRangesPayload({
  competition,
  otherActiveCompetitions = [],
  body = {},
}) {
  const mainRange = parseOptionalTrunkRange(body, competition.name);

  if (mainRange.start !== null) {
    for (const other of otherActiveCompetitions) {
      if (other.trunkStart == null || other.trunkEnd == null) continue;
      if (rangesOverlap(mainRange.start, mainRange.end, other.trunkStart, other.trunkEnd)) {
        throw new HttpError(
          409,
          `${formatRange(mainRange.start, mainRange.end)} overlaps with ${other.name} (${formatRange(other.trunkStart, other.trunkEnd)})`
        );
      }
    }
  }

  const submittedCategories = Array.isArray(body.categories) ? body.categories : [];
  const categoryById = new Map((competition.categories || []).map((c) => [c.id, c]));
  const nextCategoryRanges = new Map();

  for (const cat of competition.categories || []) {
    nextCategoryRanges.set(cat.id, {
      id: cat.id,
      name: cat.name,
      categoryType: cat.categoryType,
      gender: cat.gender,
      start: cat.trunkStart ?? null,
      end: cat.trunkEnd ?? null,
    });
  }

  for (const entry of submittedCategories) {
    const categoryId = entry?.categoryId ?? entry?.id;
    const cat = categoryById.get(categoryId);
    if (!cat) {
      throw new HttpError(404, 'Category not found in this competition.');
    }
    const parsed = parseOptionalTrunkRange(entry, cat.name);
    nextCategoryRanges.set(cat.id, {
      id: cat.id,
      name: cat.name,
      categoryType: cat.categoryType,
      gender: cat.gender,
      start: parsed.start,
      end: parsed.end,
    });
  }

  const finalizedCategories = [...nextCategoryRanges.values()];
  const setCategories = finalizedCategories.filter((c) => c.start !== null && c.end !== null);

  if (setCategories.length > 0 && mainRange.start === null) {
    throw new HttpError(
      400,
      `Set a trunk number range for ${competition.name} before setting category ranges.`
    );
  }

  for (const cat of setCategories) {
    if (cat.start < mainRange.start || cat.end > mainRange.end) {
      throw new HttpError(
        400,
        `${cat.name} (${formatRange(cat.start, cat.end)}) must be inside ${competition.name} (${formatRange(mainRange.start, mainRange.end)}).`
      );
    }
  }

  for (let i = 0; i < setCategories.length; i++) {
    for (let j = i + 1; j < setCategories.length; j++) {
      const a = setCategories[i];
      const b = setCategories[j];
      if (rangesOverlap(a.start, a.end, b.start, b.end)) {
        throw new HttpError(
          409,
          `${formatRange(b.start, b.end)} overlaps with ${a.name} (${formatRange(a.start, a.end)})`
        );
      }
    }
  }

  return {
    trunkStart: mainRange.start,
    trunkEnd: mainRange.end,
    categories: finalizedCategories,
  };
}

/**
 * Atomically saves a competition's trunk range and its category ranges.
 * Blocks the save and lists ALL orphaned participants if any already-assigned
 * trunk number would fall outside its new range.
 */
export async function saveCompetitionTrunkRanges(
  competitionId,
  body = {},
  prismaClient = getPrismaClient()
) {
  return prismaClient.$transaction(async (tx) => {
    if (typeof tx.$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${GLOBAL_TRUNK_RANGE_LOCK_KEY}))`;
    }

    const competition = await tx.competition.findUnique({
      where: { id: competitionId },
      include: {
        categories: {
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        },
      },
    });

    if (!competition) throw new HttpError(404, 'Competition not found.');
    if (!competition.isPublished || competition.isCompleted) {
      throw new HttpError(400, 'Trunk number ranges can only be configured for active competitions.');
    }

    const otherActiveCompetitions = await tx.competition.findMany({
      where: {
        id: { not: competitionId },
        isPublished: true,
        isCompleted: false,
        trunkStart: { not: null },
        trunkEnd: { not: null },
      },
      select: { id: true, name: true, trunkStart: true, trunkEnd: true },
    });

    const validated = validateCompetitionTrunkRangesPayload({
      competition,
      otherActiveCompetitions,
      body,
    });

    // Check ALL orphaned assigned participants for the competition and each category.
    const orphaned = [];
    const seenIds = new Set();

    if (validated.trunkStart === null) {
      const anyAssigned = await tx.registration.findMany({
        where: { competitionId, trunkNumber: { not: null } },
        select: { id: true, participantName: true, trunkNumber: true },
        orderBy: { trunkNumber: 'asc' },
      });
      for (const r of anyAssigned) {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          orphaned.push(r);
        }
      }
    } else {
      const outsideComp = await tx.registration.findMany({
        where: {
          competitionId,
          trunkNumber: { not: null },
          OR: [
            { trunkNumber: { lt: validated.trunkStart } },
            { trunkNumber: { gt: validated.trunkEnd } },
          ],
        },
        select: { id: true, participantName: true, trunkNumber: true },
        orderBy: { trunkNumber: 'asc' },
      });
      for (const r of outsideComp) {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          orphaned.push(r);
        }
      }
    }

    for (const cat of validated.categories) {
      const outsideCat = await tx.registration.findMany({
        where:
          cat.start === null
            ? { categoryId: cat.id, trunkNumber: { not: null } }
            : {
                categoryId: cat.id,
                trunkNumber: { not: null },
                OR: [
                  { trunkNumber: { lt: cat.start } },
                  { trunkNumber: { gt: cat.end } },
                ],
              },
        select: { id: true, participantName: true, trunkNumber: true },
        orderBy: { trunkNumber: 'asc' },
      });
      for (const r of outsideCat) {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          orphaned.push(r);
        }
      }
    }

    if (orphaned.length > 0) {
      throw new HttpError(
        409,
        `Cannot save range. Already-assigned participants would fall outside their range: ${formatOrphanList(orphaned)}.`
      );
    }

    await tx.competition.update({
      where: { id: competitionId },
      data: {
        trunkStart: validated.trunkStart,
        trunkEnd: validated.trunkEnd,
      },
    });

    for (const cat of validated.categories) {
      await tx.competitionCategory.update({
        where: { id: cat.id },
        data: { trunkStart: cat.start, trunkEnd: cat.end },
      });
    }

    const [compPaidCount, catPaidGroups, catAssignedGroups] = await Promise.all([
      tx.registration.count({ where: { competitionId, ...CONFIRMED_PAID_WHERE } }),
      tx.registration.groupBy({
        by: ['categoryId'],
        where: { competitionId, ...CONFIRMED_PAID_WHERE },
        _count: { _all: true },
      }),
      tx.registration.groupBy({
        by: ['categoryId'],
        where: { competitionId, trunkNumber: { not: null } },
        _count: { _all: true },
      }),
    ]);

    const catPaidMap = new Map(catPaidGroups.map((g) => [g.categoryId, g._count._all]));
    const catAssignedMap = new Map(catAssignedGroups.map((g) => [g.categoryId, g._count._all]));

    const updatedCompetition = {
      ...competition,
      trunkStart: validated.trunkStart,
      trunkEnd: validated.trunkEnd,
      categories: validated.categories.map((cat) => ({
        ...cat,
        trunkStart: cat.start,
        trunkEnd: cat.end,
      })),
    };

    const summary = buildCompetitionSummary(updatedCompetition, compPaidCount, catPaidMap, catAssignedMap);
    const warnings = [];
    if (summary.capacityWarning) {
      warnings.push(`${summary.name} has ${summary.rangeSize} number(s) for ${summary.paidCount} paid participant(s).`);
    }
    for (const cat of summary.categories) {
      if (cat.capacityWarning) {
        warnings.push(`${cat.name} has ${cat.rangeSize} number(s) for ${cat.paidCount} paid participant(s).`);
      }
    }

    return { competition: summary, warnings };
  });
}

/**
 * Lists confirmed, paid participants of a single competition with category filter,
 * unassigned filter, shared ranked search, pagination, and backend counts.
 */
export async function listCompetitionParticipants(
  competitionId,
  { categoryId = '', filter = '', search = '', page = 1, limit = 25 } = {},
  prismaClient = getPrismaClient()
) {
  const competition = await prismaClient.competition.findUnique({
    where: { id: competitionId },
    include: {
      categories: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] },
    },
  });
  if (!competition) {
    throw new HttpError(404, 'Competition not found.');
  }

  const safePage = Math.max(1, Number.parseInt(String(page || '1'), 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit || '25'), 10) || 25));
  const cleanSearch = typeof search === 'string' ? search.trim() : '';
  const cleanCategoryId = typeof categoryId === 'string' ? categoryId.trim() : '';
  const unassignedOnly = String(filter || '').trim().toLowerCase() === 'unassigned';

  if (cleanCategoryId && !competition.categories.some((c) => c.id === cleanCategoryId)) {
    throw new HttpError(400, 'Selected category does not belong to this competition.');
  }

  // Always compute overall competition counts using CONFIRMED_PAID_WHERE.
  const [totalPaid, assignedCount, catGroups] = await Promise.all([
    prismaClient.registration.count({
      where: { competitionId, ...CONFIRMED_PAID_WHERE },
    }),
    prismaClient.registration.count({
      where: { competitionId, ...CONFIRMED_PAID_WHERE, trunkNumber: { not: null } },
    }),
    prismaClient.registration.groupBy({
      by: ['categoryId'],
      where: { competitionId, ...CONFIRMED_PAID_WHERE },
      _count: { _all: true },
    }),
  ]);
  const catCountMap = new Map(catGroups.map((g) => [g.categoryId, g._count._all]));
  const counts = {
    total: totalPaid,
    assigned: assignedCount,
    unassigned: Math.max(0, totalPaid - assignedCount),
    categories: competition.categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      count: catCountMap.get(cat.id) || 0,
    })),
  };

  const participantSelect = {
    id: true,
    participantName: true,
    mobileNumber: true,
    registrationCode: true,
    competitionId: true,
    categoryId: true,
    gender: true,
    age: true,
    heightCm: true,
    weightKg: true,
    trunkNumber: true,
    competition: {
      select: {
        id: true,
        name: true,
        competitionType: true,
        ageEligibility: true,
        genderEligibility: true,
        registrationFee: true,
        trunkStart: true,
        trunkEnd: true,
      },
    },
    category: {
      select: {
        id: true,
        name: true,
        categoryType: true,
        gender: true,
        trunkStart: true,
        trunkEnd: true,
      },
    },
  };

  let rows = [];
  let filteredTotal = 0;
  let searchMeta = { fuzzyOnly: false, query: cleanSearch };
  let metaById = new Map();

  if (cleanSearch) {
    const searchResult = await queryRankedParticipantSearch(prismaClient, {
      rawQuery: cleanSearch,
      requireConfirmedPaid: true,
      competitionId,
      categoryId: unassignedOnly ? '' : cleanCategoryId,
      unassignedOnly,
      page: safePage,
      limit: safeLimit,
    });
    filteredTotal = searchResult.total;
    metaById = searchResult.metaById;
    searchMeta = { fuzzyOnly: searchResult.fuzzyOnly, query: cleanSearch };

    if (searchResult.ids.length > 0) {
      const unordered = await prismaClient.registration.findMany({
        where: { id: { in: searchResult.ids } },
        select: participantSelect,
      });
      const byId = new Map(unordered.map((r) => [r.id, r]));
      rows = searchResult.ids.map((id) => byId.get(id)).filter(Boolean);
    }
  } else {
    const where = {
      competitionId,
      ...CONFIRMED_PAID_WHERE,
      ...(unassignedOnly
        ? { trunkNumber: null }
        : cleanCategoryId
          ? { categoryId: cleanCategoryId }
          : {}),
    };
    [filteredTotal, rows] = await Promise.all([
      prismaClient.registration.count({ where }),
      prismaClient.registration.findMany({
        where,
        select: participantSelect,
        orderBy: [
          { trunkNumber: { sort: 'asc', nulls: 'last' } },
          { participantName: 'asc' },
        ],
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
    ]);
  }

  return {
    competition: {
      id: competition.id,
      name: competition.name,
      competitionType: competition.competitionType,
      ageEligibility: competition.ageEligibility || null,
      genderEligibility: competition.genderEligibility || 'ALL',
      registrationFee: competition.registrationFee != null ? Number(competition.registrationFee) : null,
      eventDate: competition.eventDate ? competition.eventDate.toISOString() : null,
      trunkStart: competition.trunkStart,
      trunkEnd: competition.trunkEnd,
      categories: competition.categories.map((cat) => ({
        id: cat.id,
        name: cat.name,
        categoryType: cat.categoryType,
        gender: cat.gender,
        trunkStart: cat.trunkStart,
        trunkEnd: cat.trunkEnd,
      })),
    },
    counts,
    participants: rows.map((r) => ({
      id: r.id,
      participantName: r.participantName,
      mobileNumber: r.mobileNumber,
      registrationCode: r.registrationCode,
      competitionId: r.competitionId,
      categoryId: r.categoryId,
      gender: r.gender,
      age: r.age,
      heightCm: r.heightCm != null ? Number(r.heightCm) : null,
      weightKg: r.weightKg != null ? Number(r.weightKg) : null,
      trunkNumber: r.trunkNumber,
      competition: r.competition
        ? {
            ...r.competition,
            registrationFee:
              r.competition.registrationFee != null ? Number(r.competition.registrationFee) : null,
          }
        : null,
      category: r.category || null,
      ...(metaById.has(r.id) ? { matchMeta: metaById.get(r.id) } : {}),
    })),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: filteredTotal,
      totalPages: Math.max(1, Math.ceil(filteredTotal / safeLimit)),
    },
    searchMeta,
  };
}

/**
 * Searches confirmed, paid participants across active competitions using the
 * shared ranked search helper.
 */
export async function searchTrunkParticipants(rawQuery, prismaClient = getPrismaClient()) {
  const q = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!q) return { participants: [], searchMeta: { fuzzyOnly: false, query: '' } };

  const searchResult = await queryRankedParticipantSearch(prismaClient, {
    rawQuery: q,
    requireConfirmedPaid: true,
    includeUncompletedOnly: true,
    page: 1,
    limit: 30,
  });

  if (searchResult.ids.length === 0) {
    return { participants: [], searchMeta: { fuzzyOnly: false, query: q } };
  }

  const rows = await prismaClient.registration.findMany({
    where: {
      id: { in: searchResult.ids },
      competition: { isPublished: true, isCompleted: false },
    },
    select: {
      id: true,
      participantName: true,
      mobileNumber: true,
      registrationCode: true,
      competitionId: true,
      categoryId: true,
      gender: true,
      age: true,
      heightCm: true,
      weightKg: true,
      trunkNumber: true,
      competition: {
        select: {
          id: true,
          name: true,
          competitionType: true,
          ageEligibility: true,
          genderEligibility: true,
          registrationFee: true,
          trunkStart: true,
          trunkEnd: true,
        },
      },
      category: {
        select: {
          id: true,
          name: true,
          categoryType: true,
          gender: true,
          trunkStart: true,
          trunkEnd: true,
        },
      },
    },
  });

  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = searchResult.ids.map((id) => byId.get(id)).filter(Boolean);

  return {
    participants: ordered.map((r) => ({
      id: r.id,
      participantName: r.participantName,
      mobileNumber: r.mobileNumber,
      registrationCode: r.registrationCode,
      competitionId: r.competitionId,
      categoryId: r.categoryId,
      gender: r.gender,
      age: r.age,
      heightCm: r.heightCm != null ? Number(r.heightCm) : null,
      weightKg: r.weightKg != null ? Number(r.weightKg) : null,
      trunkNumber: r.trunkNumber,
      competition: r.competition
        ? {
            ...r.competition,
            registrationFee:
              r.competition.registrationFee != null ? Number(r.competition.registrationFee) : null,
          }
        : null,
      category: r.category || null,
      matchMeta: searchResult.metaById.get(r.id) || null,
    })),
    searchMeta: { fuzzyOnly: searchResult.fuzzyOnly, query: q },
  };
}

/**
 * Finds the next free whole number inside a category's configured range.
 */
export async function suggestNextFreeTrunkNumber(tx, competitionId, categoryId) {
  const category = await tx.competitionCategory.findUnique({
    where: { id: categoryId },
    select: { id: true, name: true, competitionId: true, trunkStart: true, trunkEnd: true },
  });
  if (!category || category.competitionId !== competitionId) {
    throw new HttpError(404, 'Category not found in this competition.');
  }
  if (category.trunkStart == null || category.trunkEnd == null) {
    return { nextNumber: null, reason: `No trunk range set for ${category.name}.` };
  }

  const used = await tx.registration.findMany({
    where: {
      competitionId,
      trunkNumber: { gte: category.trunkStart, lte: category.trunkEnd },
    },
    select: { trunkNumber: true },
  });
  const usedSet = new Set(used.map((r) => r.trunkNumber));
  for (let n = category.trunkStart; n <= category.trunkEnd; n++) {
    if (!usedSet.has(n)) {
      return { nextNumber: n, trunkStart: category.trunkStart, trunkEnd: category.trunkEnd };
    }
  }
  return {
    nextNumber: null,
    trunkStart: category.trunkStart,
    trunkEnd: category.trunkEnd,
    reason: `${category.name} range (${category.trunkStart}-${category.trunkEnd}) is full.`,
  };
}

/**
 * Assigns a participant's trunk number and optionally moves category/competition
 * and updates eligibility measurements — atomically in one transaction.
 * Never modifies payment status, amount, or payment records.
 * Writes an audit entry to trunk_assignment_audits.
 */
export async function assignParticipantTrunk(
  registrationId,
  body = {},
  admin = null,
  prismaClient = getPrismaClient()
) {
  return prismaClient.$transaction(async (tx) => {
    if (typeof tx.$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${GLOBAL_TRUNK_RANGE_LOCK_KEY}))`;
    }

    const existing = await tx.registration.findUnique({
      where: { id: registrationId },
      include: {
        competition: {
          include: {
            categories: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] },
          },
        },
        category: true,
      },
    });
    if (!existing) throw new HttpError(404, 'Participant registration not found.');
    if (existing.registrationStatus !== 'CONFIRMED' || existing.paymentStatus !== 'PAID') {
      throw new HttpError(409, 'Only confirmed, paid participants can be assigned trunk numbers.');
    }

    const targetCompetitionId = body.competitionId || existing.competitionId;
    const movingCompetition = targetCompetitionId !== existing.competitionId;

    // Block edits once judging or scoring has started for source (or target) competition.
    await assertJudgingNotStarted(tx, existing.competitionId, existing.competition.name);

    const targetCompetition = movingCompetition
      ? await tx.competition.findUnique({
          where: { id: targetCompetitionId },
          include: { categories: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
        })
      : existing.competition;

    if (!targetCompetition) throw new HttpError(404, 'Target competition not found.');
    if (!targetCompetition.isPublished || targetCompetition.isCompleted) {
      throw new HttpError(400, 'Target competition must be active.');
    }

    if (movingCompetition) {
      await assertJudgingNotStarted(tx, targetCompetition.id, targetCompetition.name);
      const sourceFee = existing.competition.registrationFee != null ? Number(existing.competition.registrationFee) : null;
      const targetFee = targetCompetition.registrationFee != null ? Number(targetCompetition.registrationFee) : null;
      if (sourceFee !== targetFee) {
        throw new HttpError(409, 'Fee differs. Change not allowed here.');
      }
    }

    const targetCategoryId = body.categoryId || existing.categoryId;
    const movingCategory = movingCompetition || targetCategoryId !== existing.categoryId;
    const targetCategory = targetCompetition.categories.find((c) => c.id === targetCategoryId);
    if (!targetCategory) {
      throw new HttpError(400, 'Selected category does not belong to the selected competition.');
    }

    const nextAge = body.age !== undefined && body.age !== '' && body.age !== null ? Number(body.age) : existing.age;
    const nextWeight =
      body.weightKg !== undefined
        ? body.weightKg === '' || body.weightKg === null
          ? null
          : Number(body.weightKg)
        : existing.weightKg != null
          ? Number(existing.weightKg)
          : null;
    const nextHeight =
      body.heightCm !== undefined
        ? body.heightCm === '' || body.heightCm === null
          ? null
          : Number(body.heightCm)
        : existing.heightCm != null
          ? Number(existing.heightCm)
          : null;
    const nextGender = existing.gender;

    if (!Number.isInteger(nextAge) || nextAge < 10 || nextAge > 100) {
      throw new HttpError(400, 'Age must be a whole number between 10 and 100.');
    }
    const ageCheck = checkAgeEligibility(
      targetCompetition.ageEligibility,
      nextAge,
      targetCompetition.competitionType
    );
    if (!ageCheck.eligible) {
      throw new HttpError(400, ageCheck.message);
    }

    if (!categoryMatchesGender(targetCategory, nextGender)) {
      throw new HttpError(400, `${existing.participantName} does not meet the gender requirement for ${targetCategory.name}.`);
    }
    if (!categoryMatchesMeasurements(targetCategory, nextWeight, nextHeight)) {
      const metric = targetCategory.categoryType === 'HEIGHT' ? `height (${nextHeight ?? 'not set'} cm)` : `weight (${nextWeight ?? 'not set'} kg)`;
      throw new HttpError(400, `${existing.participantName}'s ${metric} does not fit ${targetCategory.name}.`);
    }

    // Determine next trunk number.
    // Changing category or competition clears the old number unless a new one is explicitly provided.
    const trunkProvided = body.trunkNumber !== undefined && body.trunkNumber !== null && String(body.trunkNumber).trim() !== '';
    let nextTrunkNumber;
    if (body.trunkNumber === null || body.trunkNumber === '') {
      nextTrunkNumber = null;
    } else if (trunkProvided) {
      const trunkStr = String(body.trunkNumber).trim();
      if (!/^\d+$/.test(trunkStr)) {
        throw new HttpError(400, 'Trunk number must be a whole number.');
      }
      nextTrunkNumber = Number(trunkStr);
      if (nextTrunkNumber < TRUNK_NUMBER_MIN || nextTrunkNumber > TRUNK_NUMBER_MAX) {
        throw new HttpError(400, `Trunk number must be between ${TRUNK_NUMBER_MIN} and ${TRUNK_NUMBER_MAX}.`);
      }
      assertTrunkInCategoryRange(targetCategory, nextTrunkNumber);

      const conflict = await tx.registration.findFirst({
        where: {
          competitionId: targetCompetition.id,
          trunkNumber: nextTrunkNumber,
          id: { not: existing.id },
        },
        select: { id: true, participantName: true },
      });
      if (conflict) {
        throw new HttpError(409, `Number ${nextTrunkNumber} is already assigned to ${conflict.participantName}.`);
      }
    } else {
      nextTrunkNumber = movingCategory ? null : existing.trunkNumber;
    }

    const oldValues = {
      competitionId: existing.competitionId,
      competitionName: existing.competition.name,
      categoryId: existing.categoryId,
      categoryName: existing.category?.name || null,
      trunkNumber: existing.trunkNumber,
      age: existing.age,
      weightKg: existing.weightKg != null ? Number(existing.weightKg) : null,
      heightCm: existing.heightCm != null ? Number(existing.heightCm) : null,
    };

    const updated = await tx.registration.update({
      where: { id: existing.id },
      data: {
        competitionId: targetCompetition.id,
        categoryId: targetCategory.id,
        ...(movingCategory ? { groupId: null, groupName: null } : {}),
        trunkNumber: nextTrunkNumber,
        age: nextAge,
        weightKg: nextWeight,
        heightCm: nextHeight,
      },
      select: {
        id: true,
        participantName: true,
        mobileNumber: true,
        registrationCode: true,
        competitionId: true,
        categoryId: true,
        gender: true,
        age: true,
        heightCm: true,
        weightKg: true,
        trunkNumber: true,
        competition: {
          select: {
            id: true,
            name: true,
            competitionType: true,
            ageEligibility: true,
            genderEligibility: true,
            registrationFee: true,
            trunkStart: true,
            trunkEnd: true,
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            categoryType: true,
            gender: true,
            trunkStart: true,
            trunkEnd: true,
          },
        },
      },
    });

    const newValues = {
      competitionId: updated.competitionId,
      competitionName: updated.competition.name,
      categoryId: updated.categoryId,
      categoryName: updated.category?.name || null,
      trunkNumber: updated.trunkNumber,
      age: updated.age,
      weightKg: updated.weightKg != null ? Number(updated.weightKg) : null,
      heightCm: updated.heightCm != null ? Number(updated.heightCm) : null,
    };

    if (tx.trunkAssignmentAudit?.create) {
      await tx.trunkAssignmentAudit.create({
        data: {
          registrationId: existing.id,
          competitionId: updated.competitionId,
          adminId: admin?.id || null,
          adminEmail: admin?.email || null,
          action: movingCompetition
            ? 'COMPETITION_TRANSFER'
            : movingCategory
              ? 'CATEGORY_CHANGE'
              : 'TRUNK_ASSIGNMENT',
          oldValues,
          newValues,
        },
      });
    }

    const suggestion = movingCategory && nextTrunkNumber === null
      ? await suggestNextFreeTrunkNumber(tx, targetCompetition.id, targetCategory.id)
      : null;

    return {
      participant: {
        ...updated,
        heightCm: updated.heightCm != null ? Number(updated.heightCm) : null,
        weightKg: updated.weightKg != null ? Number(updated.weightKg) : null,
        competition: {
          ...updated.competition,
          registrationFee:
            updated.competition.registrationFee != null ? Number(updated.competition.registrationFee) : null,
        },
      },
      clearedTrunk: movingCategory && existing.trunkNumber !== null && nextTrunkNumber === null,
      suggestion,
    };
  });
}

export async function setCategoryTrunkRange(competitionId, categoryId, body = {}) {
  const start = Number(body.start);
  const end = Number(body.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > TRUNK_NUMBER_MAX) {
    throw new HttpError(400, 'Enter a valid range: whole numbers from 1 to 99999, with From no greater than To.');
  }
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${GLOBAL_TRUNK_RANGE_LOCK_KEY}))`;
    const category = await tx.competitionCategory.findUnique({ where: { id: categoryId } });
    if (!category || category.competitionId !== competitionId) throw new HttpError(404, 'Category not found in this competition.');
    const competition = await tx.competition.findUnique({
      where: { id: competitionId },
      select: { name: true, trunkStart: true, trunkEnd: true },
    });
    if (competition?.trunkStart != null && competition?.trunkEnd != null) {
      if (start < competition.trunkStart || end > competition.trunkEnd) {
        throw new HttpError(
          400,
          `${category.name} (${formatRange(start, end)}) must be inside ${competition.name} (${formatRange(competition.trunkStart, competition.trunkEnd)}).`
        );
      }
    }
    const overlap = await tx.competitionCategory.findFirst({
      where: { competitionId, id: { not: categoryId }, trunkStart: { lte: end }, trunkEnd: { gte: start } },
      select: { name: true, trunkStart: true, trunkEnd: true },
    });
    if (overlap) throw new HttpError(409, `${formatRange(start, end)} overlaps with ${overlap.name} (${formatRange(overlap.trunkStart, overlap.trunkEnd)})`);
    const invalidOwn = await tx.registration.findMany({
      where: { categoryId, trunkNumber: { not: null }, OR: [{ trunkNumber: { lt: start } }, { trunkNumber: { gt: end } }] },
      select: { participantName: true, trunkNumber: true },
      orderBy: { trunkNumber: 'asc' },
    });
    if (invalidOwn.length > 0) {
      throw new HttpError(409, `Cannot save range. Already-assigned participants would fall outside their range: ${formatOrphanList(invalidOwn)}.`);
    }
    const occupied = await tx.registration.findFirst({
      where: { competitionId, categoryId: { not: categoryId }, trunkNumber: { gte: start, lte: end } },
      select: { participantName: true, trunkNumber: true },
    });
    if (occupied) throw new HttpError(409, `Trunk #${occupied.trunkNumber} already belongs to ${occupied.participantName} in another category.`);
    return tx.competitionCategory.update({ where: { id: categoryId }, data: { trunkStart: start, trunkEnd: end } });
  });
}
