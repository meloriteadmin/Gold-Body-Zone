import { ALREADY_REGISTERED, CHECKOUT_PROCESSING, assertCheckoutCapacity, checkoutClaim, isFinanciallyProtected, lockCheckoutCompetition, matchingRegistrations } from './checkoutSession.service.js';
import { CONFIRMED_PAID_WHERE, publicPaymentStatus } from './paymentSettlement.service.js';
import { getPrismaClient } from '../config/prisma.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import { HttpError } from '../utils/httpError.js';
import { REGISTRATION_INCLUDE, serializeRegistration } from '../utils/serializers.js';
import { categoryMatchesMeasurements, categoryMatchesGender, matchingCategory } from './categoryRules.js';
import { assertTrunkInCategoryRange } from './trunkRange.service.js';

/**
 * Admin participant verification & category board.
 * Every change is written to the single `registrations` row, so it is reflected
 * everywhere (registrations list, exports, trunk numbers, judging, live scoring).
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENDERS = new Set(['MALE', 'FEMALE', 'OTHER']);
const REPRESENTING = new Set(['GYM', 'INDIVIDUAL']);
const REG_STATUSES = new Set(['CONFIRMED', 'CANCELLED']);
const ATTENDANCE_PAGE_SIZE = 30;

function clean(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function participantNameMatches(query) {
  return { AND: query.split(' ').map((word) => ({ participantName: { contains: word, mode: 'insensitive' } })) };
}

function serializeWithVerification(reg) {
  const base = serializeRegistration(reg);
  return {
    ...base,
    aadhaarLast4: reg.aadhaarLast4 || null,
    verifiedAt: reg.verifiedAt ? new Date(reg.verifiedAt).toISOString() : null,
  };
}

async function loadCompetitionWithCategories(prisma, competitionId) {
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

/**
 * Searches participants of one competition by name, email, phone, registration code,
 * trunk number, gym, district or Aadhaar last 4 digits.
 */
export async function searchCompetitionParticipants(competitionId, rawQuery) {
  const prisma = getPrismaClient();
  await loadCompetitionWithCategories(prisma, competitionId);
  const q = clean(rawQuery);
  if (!q) return { participants: [], query: '' };

  const or = [
    { participantName: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { mobileNumber: { contains: q } },
    { registrationCode: { contains: q, mode: 'insensitive' } },
    { gymName: { contains: q, mode: 'insensitive' } },
    { district: { contains: q, mode: 'insensitive' } },
  ];
  const digits = q.replace(/\D/g, '');
  // Phone numbers typed with spaces/dashes (e.g. "98765 43210")
  if (digits.length >= 4 && /^[\d\s+\-()]+$/.test(q)) {
    or.push({ mobileNumber: { contains: digits } });
  }
  if (/^#?\d{1,6}$/.test(q)) {
    or.push({ trunkNumber: Number(digits) });
  }
  if (/^\d{4}$/.test(q)) {
    or.push({ aadhaarLast4: q });
  }
  // Multi-word names in any order: every word must match the name
  const words = q.split(' ').filter((w) => w.length > 1);
  if (words.length > 1) {
    or.push(participantNameMatches(words.join(' ')));
  }

  const registrations = await prisma.registration.findMany({
    where: { competitionId, ...CONFIRMED_PAID_WHERE, OR: or },
    include: REGISTRATION_INCLUDE,
    orderBy: [{ trunkNumber: 'asc' }, { participantName: 'asc' }],
    take: 50,
  });

  // Exact trunk-number matches first
  const exactTrunk = /^#?\d{1,6}$/.test(q) ? Number(digits) : null;
  registrations.sort((a, b) => {
    const ae = exactTrunk != null && a.trunkNumber === exactTrunk ? 0 : 1;
    const be = exactTrunk != null && b.trunkNumber === exactTrunk ? 0 : 1;
    return ae - be;
  });

  return { participants: registrations.map(serializeWithVerification), query: q };
}

export async function searchAttendanceParticipants(rawQuery, rawCursor) {
  const query = clean(rawQuery);
  const cursor = clean(rawCursor);
  if (!query) return { participants: [], nextCursor: null };
  if (query.length > 120 || cursor.length > 80) throw new HttpError(400, 'Invalid attendance search.');

  const matches = [
    participantNameMatches(query),
    { registrationCode: { contains: query, mode: 'insensitive' } },
  ];
  if (/^[\d\s+()-]+$/.test(query) && /\d/.test(query)) {
    matches.push({ mobileNumber: { contains: query.replace(/\D/g, '') } });
  }

  const registrations = await getPrismaClient().registration.findMany({
    where: { competition: { isCompleted: false }, OR: matches },
    select: {
      id: true, participantName: true, registrationCode: true, competitionId: true,
      age: true, heightCm: true, weightKg: true, trunkNumber: true, verifiedAt: true,
      registrationStatus: true, paymentStatus: true, groupName: true,
      competition: { select: { name: true, eventDate: true } },
      category: { select: { id: true, name: true, categoryType: true } },
      payment: {
        select: { status: true, cashfreeConfirmedAt: true, cashfreeOrderId: true, cashfreePaymentId: true, manualConfirmation: true, verificationSource: true },
      },
    },
    orderBy: [{ participantName: 'asc' }, { id: 'asc' }],
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    take: ATTENDANCE_PAGE_SIZE + 1,
  });
  const page = registrations.slice(0, ATTENDANCE_PAGE_SIZE);
  return {
    participants: page.map(({ payment, ...entry }) => {
      const paymentStatus = publicPaymentStatus({ ...entry, payment });
      return {
        ...entry,
        heightCm: entry.heightCm == null ? null : Number(entry.heightCm),
        weightKg: entry.weightKg == null ? null : Number(entry.weightKg),
        paymentStatus,
        canCheckIn: entry.registrationStatus === 'CONFIRMED' && payment?.status === 'PAID' && paymentStatus === 'PAID',
      };
    }),
    nextCursor: registrations.length > ATTENDANCE_PAGE_SIZE ? page.at(-1).id : null,
  };
}

export async function listAttendanceCompetitions() {
  const competitions = await getPrismaClient().competition.findMany({
    where: { isCompleted: false, categories: { some: {} } },
    select: {
      id: true, name: true, eventDate: true,
      categories: { select: { id: true, name: true, categoryType: true }, orderBy: { sortOrder: 'asc' } },
    },
    orderBy: [{ eventDate: 'asc' }, { name: 'asc' }],
  });
  return { competitions };
}

function transferCategory(competition, requestedCategoryId, weight, height, gender) {
  const preferred = competition.categories.find(({ id }) => id === requestedCategoryId);
  if (requestedCategoryId && !preferred) {
    throw new HttpError(400, 'Select a category from the destination competition.');
  }
  const matches = competition.categories.filter((category) =>
    (!preferred || category.categoryType === preferred.categoryType) &&
    (category.categoryType !== 'WEIGHT' || weight != null) &&
    (category.categoryType !== 'HEIGHT' || height != null) &&
    categoryMatchesGender(category, gender) && categoryMatchesMeasurements(category, weight, height)
  );
  if (matches.length === 1) return matches[0];
  const selected = matches.find(({ id }) => id === preferred?.id);
  if (selected) return selected;
  if (!matches.length) throw new HttpError(400, 'No category in the destination competition matches the athlete’s details.');
  throw new HttpError(400, 'More than one category matches. Select the intended category.');
}

async function assertRegistrationCanTransfer(tx, registration) {
  const { id, competitionId } = registration;
  const [heat, selections, rankings, state] = await Promise.all([
    tx.liveHeat.findFirst({
      where: { competitionId, status: { not: 'CANCELLED' }, participantIds: { array_contains: [id] } },
      select: { id: true },
    }),
    tx.judgeSemifinalistSelection.count({ where: { registrationId: id } }),
    tx.judgeRanking.count({ where: { registrationId: id } }),
    tx.liveCompetitionState.findUnique({ where: { competitionId }, select: {
      round1Qualifiers: true, round1Advancements: true, categoryPlacements: true, titleAwards: true,
    } }),
  ]);
  const hasResult = [state?.round1Qualifiers, state?.round1Advancements, state?.categoryPlacements]
    .some((groups) => Object.values(groups || {}).some((ids) => Array.isArray(ids) && ids.includes(id))) ||
    (Array.isArray(state?.titleAwards) && state.titleAwards.some((award) => award?.registrationId === id));
  if (heat || selections || rankings || hasResult) {
    throw new HttpError(409, 'This athlete is already on a judging form or has recorded results. Resolve the judging records before moving the registration.');
  }
}

/**
 * Category-wise board: every category (and group) of a competition with its participants.
 */
export async function getCompetitionCategoryBoard(competitionId) {
  const prisma = getPrismaClient();
  const competition = await loadCompetitionWithCategories(prisma, competitionId);
  const registrations = await prisma.registration.findMany({
    where: { competitionId, ...CONFIRMED_PAID_WHERE },
    include: REGISTRATION_INCLUDE,
    orderBy: [{ trunkNumber: 'asc' }, { createdAt: 'asc' }],
  });
  const all = registrations.map(serializeWithVerification);
  const mismatch = all.filter((r) => {
    const category = competition.categories.find((c) => c.id === r.categoryId);
    return category && (!categoryMatchesMeasurements(category, r.weightKg, r.heightCm) || !categoryMatchesGender(category, r.gender));
  });

  const summarize = (list) => ({
    total: list.length,
    confirmedPaid: list.filter((r) => r.registrationStatus === 'CONFIRMED' && r.paymentStatus === 'PAID').length,
    pendingPayment: list.filter((r) => r.paymentStatus !== 'PAID' && r.registrationStatus !== 'CANCELLED').length,
    cancelled: list.filter((r) => r.registrationStatus === 'CANCELLED').length,
    withTrunk: list.filter((r) => r.trunkNumber != null).length,
    verified: list.filter((r) => r.verifiedAt).length,
    verifiedWithTrunk: list.filter((r) => r.registrationStatus === 'CONFIRMED' && r.paymentStatus === 'PAID' && r.verifiedAt && r.trunkNumber != null).length,
  });

  const categories = competition.categories.map((cat) => {
    const inCat = all.filter((r) => r.categoryId === cat.id);
    return {
      id: cat.id,
      name: cat.name,
      gender: cat.gender,
      categoryType: cat.categoryType,
      ruleNote: cat.ruleNote || null,
      sortOrder: cat.sortOrder,
      trunkStart: cat.trunkStart,
      trunkEnd: cat.trunkEnd,
      summary: summarize(inCat),
      groups: (cat.groups || []).map((g) => {
        const inGroup = inCat.filter((r) => r.groupId === g.id);
        return { id: g.id, name: g.name, summary: summarize(inGroup) };
      }),
      ungroupedCount: inCat.filter((r) => !r.groupId).length,
      participants: inCat,
    };
  });

  const knownCategoryIds = new Set(competition.categories.map((c) => c.id));
  const orphans = all.filter((r) => !knownCategoryIds.has(r.categoryId));

  return {
    competition: {
      id: competition.id,
      name: competition.name,
      competitionType: competition.competitionType,
      venue: competition.venue,
      eventDate: competition.eventDate ? competition.eventDate.toISOString() : null,
      isCompleted: competition.isCompleted,
    },
    summary: summarize(all),
    categories,
    uncategorized: orphans,
    measurementWarnings: mismatch.map((r) => ({ id: r.id, participantName: r.participantName, categoryId: r.categoryId })),
  };
}

/**
 * Updates any participant detail. Only provided fields are changed.
 * Payment status is never editable here (it is controlled by verified payments).
 */
export async function updateParticipantDetails(registrationId, body = {}) {
  const prisma = getPrismaClient();
  const existing = await prisma.registration.findUnique({ where: { id: registrationId } });
  if (!existing) throw new HttpError(404, 'Participant registration not found.');
  if (body.paymentStatus !== undefined) {
    throw new HttpError(403, 'Payment status cannot be edited here. It is updated only by verified payments.');
  }

  if (body.expectedCompetitionId !== undefined && body.expectedCompetitionId !== existing.competitionId) {
    throw new HttpError(409, 'This registration has already moved. Refresh attendance and try again.');
  }
  const competitionId = body.competitionId === undefined ? existing.competitionId : clean(body.competitionId);
  if (!competitionId) throw new HttpError(400, 'Select a destination competition.');
  const moving = competitionId !== existing.competitionId;
  const competition = await loadCompetitionWithCategories(prisma, competitionId);
  if ((moving || body.verified === true) && competition.isCompleted) {
    throw new HttpError(409, 'Select a competition that is still active.');
  }
  const data = {};
  if (moving) data.competitionId = competitionId;

  if (body.participantName !== undefined) {
    const v = clean(body.participantName);
    if (v.length < 2 || v.length > 120) throw new HttpError(400, 'Full name must be between 2 and 120 characters.');
    data.participantName = v;
  }
  if (body.email !== undefined) {
    const v = clean(body.email).toLowerCase();
    if (v && (!EMAIL_REGEX.test(v) || v.length > 160)) throw new HttpError(400, 'Please enter a valid email address.');
    data.email = v || null;
  }
  if (body.mobileNumber !== undefined) {
    const v = clean(String(body.mobileNumber ?? '')).replace(/[^\d+]/g, '');
    const digits = v.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) throw new HttpError(400, 'Mobile number must contain 10 to 15 digits.');
    data.mobileNumber = v;
  }
  if (body.gender !== undefined) {
    const v = clean(body.gender).toUpperCase();
    if (!GENDERS.has(v)) throw new HttpError(400, 'Gender must be Male, Female or Other.');
    data.gender = v;
  }
  if (body.age !== undefined) {
    const v = Number(body.age);
    if (!Number.isInteger(v) || v < 10 || v > 100) throw new HttpError(400, 'Age must be a whole number between 10 and 100.');
    data.age = v;
  }
  if (body.heightCm !== undefined) {
    if (body.heightCm === null || body.heightCm === '') {
      data.heightCm = null;
    } else {
      const v = Number(body.heightCm);
      if (Number.isNaN(v) || v < 80 || v > 260) throw new HttpError(400, 'Height must be between 80 and 260 cm.');
      data.heightCm = Number(v.toFixed(2));
    }
  }
  if (body.weightKg !== undefined) {
    if (body.weightKg === null || body.weightKg === '') {
      data.weightKg = null;
    } else {
      const v = Number(body.weightKg);
      if (Number.isNaN(v) || v < 25 || v > 300) throw new HttpError(400, 'Weight must be between 25 and 300 kg.');
      data.weightKg = Number(v.toFixed(2));
    }
  }
  if (body.district !== undefined) {
    const v = clean(body.district);
    if (v.length < 2 || v.length > 100) throw new HttpError(400, 'District must be between 2 and 100 characters.');
    data.district = v;
  }

  const representingType =
    body.representingType !== undefined ? clean(body.representingType).toUpperCase() : existing.representingType;
  if (!REPRESENTING.has(representingType)) throw new HttpError(400, 'Representing must be Gym or Individual.');
  if (body.representingType !== undefined) data.representingType = representingType;
  if (body.gymName !== undefined || body.representingType !== undefined) {
    let gym = body.gymName !== undefined ? clean(body.gymName) : existing.gymName;
    if (representingType === 'INDIVIDUAL') {
      gym = gym || 'Other / Individual';
    } else if (gym.length < 2 || gym.length > 120) {
      throw new HttpError(400, 'Gym name must be between 2 and 120 characters.');
    }
    data.gymName = gym;
  }

  // Category & group (moving a participant to the correct category)
  const measuredWeight = data.weightKg !== undefined ? data.weightKg : existing.weightKg;
  const measuredHeight = data.heightCm !== undefined ? data.heightCm : existing.heightCm;
  const gender = data.gender !== undefined ? data.gender : existing.gender;
  const requestedCategoryId = clean(body.categoryId);
  let category = moving
    ? transferCategory(competition, requestedCategoryId, measuredWeight, measuredHeight, gender)
    : competition.categories.find((c) => c.id === (body.categoryId === undefined ? existing.categoryId : requestedCategoryId));
  if (!category) throw new HttpError(400, 'Selected category does not belong to this competition.');
  if (!categoryMatchesMeasurements(category, measuredWeight, measuredHeight) || !categoryMatchesGender(category, gender)) {
    const match = matchingCategory(competition.categories, category, measuredWeight, measuredHeight, gender);
    if (!match) throw new HttpError(400, `Measurements do not fit ${category.name}. Choose a matching category or correct the measurements.`);
    category = match;
  }
  const categoryId = category.id;
  if (categoryId !== existing.categoryId) data.categoryId = categoryId;
  if (categoryId !== existing.categoryId || body.groupId !== undefined) {
    let groupId = body.groupId !== undefined ? clean(body.groupId) || null : moving ? null : existing.groupId;
    let group = groupId ? category.groups.find((g) => g.id === groupId) : null;
    if (groupId && !group) {
      if (body.groupId !== undefined) {
        throw new HttpError(400, 'Selected group does not belong to the selected category.');
      }
      // Category changed and the old group belongs to the old category: clear it.
      groupId = null;
      group = null;
    }
    data.groupId = groupId;
    data.groupName = group ? group.name : null;
  }

  if (body.registrationStatus !== undefined) {
    const v = clean(body.registrationStatus).toUpperCase();
    if (v !== existing.registrationStatus && !REG_STATUSES.has(v)) throw new HttpError(400, 'Invalid registration status.');
    if (v === 'CONFIRMED' && existing.paymentStatus !== 'PAID') throw new HttpError(409, 'Only paid registrations can be confirmed.');
    data.registrationStatus = v;
  }

  if (moving || body.verified === true) {
    const ageCheck = checkAgeEligibility(competition.ageEligibility, data.age ?? existing.age, competition.competitionType);
    if (!ageCheck.eligible) throw new HttpError(400, ageCheck.message);
    if ((competition.genderEligibility === 'MALE_ONLY' && gender !== 'MALE') ||
        (competition.genderEligibility === 'FEMALE_ONLY' && gender !== 'FEMALE')) {
      throw new HttpError(400, 'The athlete does not meet the competition’s gender eligibility.');
    }
    if (category.categoryType === 'HEIGHT' && measuredHeight == null) throw new HttpError(400, 'Enter the participant’s height.');
    if (category.categoryType === 'WEIGHT' && measuredWeight == null) throw new HttpError(400, 'Enter the participant’s weight.');
  }
  if (body.verified !== undefined) {
    if (typeof body.verified !== 'boolean') throw new HttpError(400, 'Attendance must be present or absent.');
    data.verifiedAt = body.verified ? (!moving && existing.verifiedAt) || new Date() : null;
  } else if (moving) {
    data.verifiedAt = null;
  }

  let trunkChange = false;
  if (body.trunkNumber !== undefined) {
    if (body.trunkNumber === null || body.trunkNumber === '') {
      data.trunkNumber = null;
      trunkChange = existing.trunkNumber !== null;
    } else {
      const v = Number(body.trunkNumber);
      if (!Number.isInteger(v) || v <= 0 || v > 99999) {
        throw new HttpError(400, 'Trunk number must be a positive whole number.');
      }
      data.trunkNumber = v;
      trunkChange = existing.trunkNumber !== v;
    }
  }

  if (Object.keys(data).length === 0) {
    const current = await prisma.registration.findUnique({ where: { id: registrationId }, include: REGISTRATION_INCLUDE });
    return serializeWithVerification(current);
  }

  const judgingFields = ['categoryId', 'groupId', 'trunkNumber', 'registrationStatus', 'weightKg', 'heightCm', 'gender', 'verifiedAt'];
  if (judgingFields.some((field) => Object.hasOwn(data, field) && data[field] !== existing[field])) {
    const removingAttendance = Object.hasOwn(data, 'verifiedAt') && !data.verifiedAt && existing.verifiedAt;
    const nonVerifyChanged = ['categoryId', 'groupId', 'trunkNumber', 'registrationStatus', 'weightKg', 'heightCm', 'gender']
      .some((field) => Object.hasOwn(data, field) && data[field] !== existing[field]);
    if (nonVerifyChanged || removingAttendance) {
      const openHeat = await prisma.liveHeat.findFirst({
        where: { competitionId: existing.competitionId, status: 'OPEN' },
        select: { participantIds: true },
      });
      if (Array.isArray(openHeat?.participantIds) && openHeat.participantIds.includes(registrationId)) {
        throw new HttpError(409, 'This participant is on the current judging form. Close or cancel the form before changing their attendance, category, measurements, trunk number or eligibility.');
      }
    }
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (moving) {
        let destination;
        for (const id of [existing.competitionId, competitionId].sort()) {
          const locked = await lockCheckoutCompetition(tx, id);
          if (id === competitionId) destination = locked;
        }
        if (destination.isCompleted) throw new HttpError(409, 'Select a competition that is still active.');
        const latest = await loadCompetitionWithCategories(tx, competitionId);
        if (latest.updatedAt.getTime() !== competition.updatedAt.getTime() ||
            transferCategory(latest, requestedCategoryId, measuredWeight, measuredHeight, gender).id !== categoryId) {
          throw new HttpError(409, 'The destination competition changed. Review its categories and try again.');
        }
        await assertCheckoutCapacity(tx, destination);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`live:${existing.competitionId}`}))`;
        await assertRegistrationCanTransfer(tx, existing);
      } else if (body.verified === true) {
        const locked = await lockCheckoutCompetition(tx, competitionId);
        if (locked.isCompleted) throw new HttpError(409, 'This competition is completed.');
      } else {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${existing.competitionId}))`;
      }
      if (body.expectedCompetitionId !== undefined || moving) {
        const current = await tx.registration.findUnique({ where: { id: registrationId }, select: { competitionId: true, updatedAt: true } });
        if (current?.competitionId !== existing.competitionId || current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
          throw new HttpError(409, 'This registration changed while you were editing. Refresh attendance and try again.');
        }
      }
      if (moving || body.verified === true) {
        const eligible = await tx.registration.findFirst({
          where: { id: registrationId, ...CONFIRMED_PAID_WHERE },
          select: { id: true },
        });
        if (!eligible || data.registrationStatus === 'CANCELLED') {
          throw new HttpError(409, 'Check-in requires a confirmed registration with verified payment.');
        }
      }
      const trunkNumber = data.trunkNumber === undefined ? existing.trunkNumber : data.trunkNumber;
      if ((moving || trunkChange) && trunkNumber != null) {
        const duplicate = await tx.registration.findFirst({
          where: { competitionId, trunkNumber, NOT: { id: registrationId } },
          select: { participantName: true, registrationCode: true },
        });
        if (duplicate) {
          throw new HttpError(
            409,
            `Trunk number ${trunkNumber} is already assigned to ${duplicate.participantName} (${duplicate.registrationCode}) in ${competition.name}.`
          );
        }
        await tx.competition.updateMany({
          where: { id: competitionId, trunkNumbersAssignedAt: null },
          data: { trunkNumbersAssignedAt: new Date() },
        });
      }
      const identityChanged = ['competitionId', 'participantName', 'mobileNumber', 'categoryId', 'groupId']
        .some((field) => Object.hasOwn(data, field) && data[field] !== existing[field]);
      if (identityChanged && existing.paymentStatus === 'PAID') {
        const details = { ...existing, ...data };
        const claim = checkoutClaim(details);
        const matches = await matchingRegistrations(tx, details);
        if (matches.some((row) => row.id !== existing.id && row.paymentStatus !== 'REFUNDED' &&
            isFinanciallyProtected(row))) throw new HttpError(409, ALREADY_REGISTERED);
        const checkout = await tx.checkoutSession.findUnique({ where: { claim } });
        if (checkout) throw new HttpError(409, CHECKOUT_PROCESSING);
        data.checkoutClaim = claim;
      }
      return tx.registration.update({
        where: { id: registrationId },
        data,
        include: REGISTRATION_INCLUDE,
      });
    });
    return serializeWithVerification(updated);
  } catch (err) {
    if (err?.code === 'P2002') {
      throw new HttpError(409, 'Another participant already uses this trunk number or registration details in this competition.');
    }
    throw err;
  }
}

/**
 * Suggests the next free trunk number for a competition.
 */
export async function getNextFreeTrunkNumber(competitionId, categoryId) {
  const prisma = getPrismaClient();
  const category = await prisma.competitionCategory.findUnique({ where: { id: categoryId || '' } });
  if (!category || category.competitionId !== competitionId) throw new HttpError(400, 'Choose a category first.');
  assertTrunkInCategoryRange(category, category.trunkStart);
  const used = await prisma.registration.findMany({
    where: { competitionId, trunkNumber: { not: null } },
    select: { trunkNumber: true },
  });
  const set = new Set(used.map((r) => r.trunkNumber));
  let n = category.trunkStart;
  while (set.has(n) && n <= category.trunkEnd) n++;
  if (n > category.trunkEnd) throw new HttpError(409, `${category.name} has no free trunk numbers in ${category.trunkStart}–${category.trunkEnd}.`);
  return { nextTrunkNumber: n };
}
