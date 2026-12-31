import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { MANUAL_ORDER_RESERVED, createCashfreeUpiQr, toPaisa } from '../services/cashfree.service.js';
import {
  ALREADY_REGISTERED, CHECKOUT_PROCESSING, assertCheckoutCapacity, checkoutClaim, checkoutDetails,
  checkoutResponse, closeCheckoutForOffline, inspectCheckoutSession, isFinanciallyProtected,
  lockCheckoutCompetition, matchingRegistrations, startCheckoutSession,
} from '../services/checkoutSession.service.js';
import {
  generateRegistrationsCsv,
  generateRegistrationsExcel,
} from '../services/export.service.js';
import {
  CONFIRMED_PAID_WHERE, isCollectionBlocked, isManualPayment, publicPaymentStatus, verifyCashfreePayment,
} from '../services/paymentSettlement.service.js';
import { categoryMatchesMeasurements, categoryMatchesGender } from '../services/categoryRules.js';
import { HttpError } from '../utils/httpError.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import {
  generateRegistrationCode,
  validatePublicRegistration,
  validateRegistrationStatusUpdate,
} from '../utils/registrationValidation.js';
import { queryRankedParticipantSearch } from '../services/adminSearch.service.js';
import { serializeRegistration } from '../utils/serializers.js';

const REGISTRATION_INCLUDE = {
  competition: {
    select: {
      id: true,
      name: true,
      slug: true,
      competitionType: true,
      registrationFee: true,
    },
  },
  category: {
    select: {
      id: true,
      name: true,
      gender: true,
      categoryType: true,
    },
  },
  group: {
    select: {
      id: true,
      name: true,
    },
  },
  payment: true,
};

async function buildRegistrationSummary(prisma, competitionId, source) {
  const where = { competitionId, ...CONFIRMED_PAID_WHERE };
  if (source === 'ONLINE') where.isManual = false;
  else if (source === 'MANUAL') where.isManual = true;
  const count = await prisma.registration.count({ where });
  return { total: count, confirmed: count, paid: count };
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function searchTokens(value) {
  const normalized = normalizeSearchText(value);
  return normalized ? normalized.split(' ') : [];
}

const SEARCH_SYNONYMS = new Map([
  ['txn', 'transaction'],
  ['trans', 'transaction'],
  ['reg', 'registration'],
  ['mob', 'mobile'],
  ['phone', 'mobile'],
]);

function expandedSearchTokens(value) {
  return searchTokens(value).map((token) => SEARCH_SYNONYMS.get(token) || token);
}

function characterNgramSimilarity(a, b) {
  const left = normalizeSearchText(a);
  const right = normalizeSearchText(b);
  if (left.length < 3 || right.length < 3) return 0;
  const grams = (value) => new Set(Array.from({ length: value.length - 2 }, (_, index) => value.slice(index, index + 3)));
  const leftGrams = grams(left);
  const rightGrams = grams(right);
  const intersection = [...leftGrams].filter((gram) => rightGrams.has(gram)).length;
  return (2 * intersection) / (leftGrams.size + rightGrams.size);
}

function editDistance(a, b) {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j];
  }
  return previous[b.length];
}

function soundex(value) {
  const word = normalizeSearchText(value).replace(/\s+/g, '');
  if (!word) return '';
  const first = word[0].toUpperCase();
  const codes = { b: '1', f: '1', p: '1', v: '1', c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2', d: '3', t: '3', l: '4', m: '5', n: '5', r: '6' };
  let output = first;
  let previous = codes[word[0]] || '';
  for (const character of word.slice(1)) {
    const code = codes[character] || '';
    if (code && code !== previous) output += code;
    previous = code;
    if (output.length === 4) break;
  }
  return output.padEnd(4, '0');
}

function manualReference(payment) {
  const confirmation = payment?.manualConfirmation;
  return confirmation && typeof confirmation === 'object' && !Array.isArray(confirmation)
    ? confirmation.reference
    : '';
}

export function rankPaymentSearchRow(row, rawQuery, corpusStats = null) {
  const query = normalizeSearchText(rawQuery);
  const queryTokens = expandedSearchTokens(rawQuery);
  if (!query || queryTokens.length === 0) return 0;

  const fields = [
    { value: row.participantName, weight: 5 },
    { value: row.registrationCode, weight: 4 },
    { value: row.email, weight: 3 },
    { value: row.mobileNumber, weight: 3 },
    { value: row.payment?.cashfreeOrderId, weight: 3 },
    { value: row.payment?.cashfreePaymentId, weight: 3 },
    { value: manualReference(row.payment), weight: 3 },
  ].map((field) => ({ ...field, text: normalizeSearchText(field.value) }));

  const allTokens = fields.flatMap((field) => searchTokens(field.text));
  const allowedDistance = (token) => token.length <= 2 ? 0 : token.length <= 5 ? 1 : 2;
  const shortPrefixQuery = queryTokens.length === 1 && queryTokens[0].length <= 2;
  const nameTokens = searchTokens(row.participantName);

  // One- and two-character queries are intentionally strict: they search the
  // participant name by token prefix only. This prevents a name such as
  // "Karan" from appearing because an unrelated email or reference contains
  // the letter "a".
  if (shortPrefixQuery && !nameTokens.some((token) => token.startsWith(queryTokens[0]))) return 0;

  // Multi-word queries use AND semantics across the complete participant
  // profile, as required by the search specification.
  const everyTokenMatches = queryTokens.every((token) => {
    if (allTokens.some((candidate) => candidate === token || candidate.startsWith(token))) return true;
    const distance = allowedDistance(token);
    return distance > 0 && allTokens.some((candidate) => editDistance(token, candidate) <= distance);
  });
  if (!everyTokenMatches) return 0;

  let score = 0;
  for (const field of fields) {
    if (!field.text) continue;
    const tokens = searchTokens(field.text);
    if (shortPrefixQuery && field.weight !== 5) continue;
    if (field.text === query) score = Math.max(score, 10 * field.weight);
    else if (field.text.startsWith(query)) score = Math.max(score, 7 * field.weight);
    else if (queryTokens.every((token) => tokens.some((candidate) => candidate.startsWith(token)))) {
      score = Math.max(score, 5 * field.weight);
    } else if (queryTokens.every((token) => {
      const distance = allowedDistance(token);
      return distance > 0 && tokens.some((candidate) => editDistance(token, candidate) <= distance);
    })) {
      score = Math.max(score, 2 * field.weight);
    } else if (field.text.includes(query)) {
      score = Math.max(score, field.weight);
    }

    // TF-IDF rewards rare, informative terms and normalizes long fields.
    if (corpusStats) {
      const termFrequency = new Map();
      for (const token of tokens) termFrequency.set(token, (termFrequency.get(token) || 0) + 1);
      const lexicalScore = queryTokens.reduce((sum, token) => {
        const tf = termFrequency.get(token) || 0;
        const documentFrequency = corpusStats.documentFrequency.get(token) || 0;
        const idf = Math.log((corpusStats.documentCount + 1) / (documentFrequency + 1)) + 1;
        return sum + (tf / Math.max(1, Math.sqrt(tokens.length))) * idf;
      }, 0);
      score += lexicalScore * field.weight;
    }

    score += characterNgramSimilarity(query, field.text) * field.weight;

    // Phonetic matching is a lower-weight tie breaker for names only.
    if (field.weight === 5 && queryTokens.length === 1 && soundex(tokens[0]) === soundex(queryTokens[0])) {
      score = Math.max(score, 2 * field.weight);
    }
  }
  // A multi-word query may intentionally span fields (for example, a name
  // token plus an organization token). Keep that AND match visible even when
  // no single field contains every token.
  if (score === 0 && queryTokens.length > 1) score = 1;
  return score;
}

function buildSearchCorpusStats(rows) {
  const documentFrequency = new Map();
  for (const row of rows) {
    const values = [row.participantName, row.email, row.mobileNumber, row.registrationCode,
      row.payment?.cashfreeOrderId, row.payment?.cashfreePaymentId, manualReference(row.payment)];
    const uniqueTokens = new Set(values.flatMap((value) => searchTokens(value)));
    for (const token of uniqueTokens) documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
  }
  return { documentCount: rows.length, documentFrequency };
}

export async function listRegistrations(req, res, next) {
  try {
    const prisma = getPrismaClient();

    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const competitionId =
      typeof req.query.competitionId === 'string'
        ? req.query.competitionId.trim()
        : '';
    const categoryId =
      typeof req.query.categoryId === 'string'
        ? req.query.categoryId.trim()
        : '';
    const groupId =
      typeof req.query.groupId === 'string'
        ? req.query.groupId.trim()
        : '';
    const source =
      typeof req.query.source === 'string'
        ? req.query.source.trim().toUpperCase()
        : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : '';
    const orderBy =
      sort === 'oldest'
        ? { createdAt: 'asc' }
        : sort === 'paidAt'
          ? [
              { payment: { paidAt: { sort: 'desc', nulls: 'last' } } },
              { createdAt: 'desc' },
            ]
          : { createdAt: 'desc' };

    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit || '15', 10) || 15)
    );

    const where = { ...CONFIRMED_PAID_WHERE };

    if (competitionId) {
      where.competitionId = competitionId;
    }

    if (categoryId) {
      where.categoryId = categoryId;
    }

    if (groupId) {
      where.groupId = groupId;
    }

    if (source === 'ONLINE') {
      where.isManual = false;
    } else if (source === 'MANUAL') {
      where.isManual = true;
    }

    let total;
    let registrations;
    let summary;
    let searchMeta = { fuzzyOnly: false, query: '' };
    let metaById = new Map();

    if (search) {
      const searchResult = await queryRankedParticipantSearch(prisma, {
        rawQuery: search,
        requireConfirmedPaid: true,
        competitionId,
        categoryId,
        groupId,
        source,
        page,
        limit,
      });
      total = searchResult.total;
      metaById = searchResult.metaById;
      searchMeta = {
        fuzzyOnly: searchResult.fuzzyOnly,
        query: search,
      };
      const pageRows = searchResult.ids.length
        ? await prisma.registration.findMany({
            where: { id: { in: searchResult.ids } },
            include: REGISTRATION_INCLUDE,
          })
        : [];
      const byId = new Map(pageRows.map((row) => [row.id, row]));
      registrations = searchResult.ids.map((id) => byId.get(id)).filter(Boolean);
      summary = competitionId ? await buildRegistrationSummary(prisma, competitionId, source) : null;
    } else {
      [total, registrations, summary] = await Promise.all([
        prisma.registration.count({ where }),
        prisma.registration.findMany({
          where,
          include: REGISTRATION_INCLUDE,
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
        }),
        competitionId ? buildRegistrationSummary(prisma, competitionId, source) : null,
      ]);
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));

    const safeRegistrations = registrations.map((row) => {
      const serialized = serializeRegistration(row);
      const matchMeta = metaById.get(row.id) || null;
      if (serialized?.payment && 'cashfreeVerification' in serialized.payment) {
        const { cashfreeVerification: _omit, ...paymentWithoutRaw } = serialized.payment;
        return { ...serialized, payment: paymentWithoutRaw, ...(matchMeta && { matchMeta }) };
      }
      return { ...serialized, ...(matchMeta && { matchMeta }) };
    });

    res.status(200).json({
      registrations: safeRegistrations,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      searchMeta,
      // Overall counts for the whole competition (not only the current page).
      summary,
    });
  } catch (err) {
    next(err);
  }
}

export async function getRegistrationById(req, res, next) {
  try {
    const prisma = getPrismaClient();
    const registration = await prisma.registration.findUnique({
      where: { id: req.params.id },
      include: REGISTRATION_INCLUDE,
    });

    if (!registration) {
      throw new HttpError(404, 'Registration not found.');
    }

    res.status(200).json({
      registration: serializeRegistration(registration),
    });
  } catch (err) {
    next(err);
  }
}

export async function updateRegistrationStatus(req, res, next) {
  try {
    if (req.body.paymentStatus !== undefined) {
      throw new HttpError(
        403,
        'Payment status can only be updated by verified backend payment checks or Cashfree webhooks.'
      );
    }

    const nextStatus = validateRegistrationStatusUpdate(
      req.body.registrationStatus
    );
    const prisma = getPrismaClient();

    const existing = await prisma.registration.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      throw new HttpError(404, 'Registration not found.');
    }

    if (nextStatus === 'PENDING' || (nextStatus === 'CONFIRMED' && existing.paymentStatus !== 'PAID')) {
      throw new HttpError(409, 'Only paid registrations can be confirmed.');
    }

    if (nextStatus === 'CANCELLED') {
      const openHeat = await prisma.liveHeat.findFirst({ where: { competitionId: existing.competitionId, status: 'OPEN' }, select: { participantIds: true } });
      if (Array.isArray(openHeat?.participantIds) && openHeat.participantIds.includes(existing.id)) {
        throw new HttpError(400, 'Close or cancel the active judging form before removing this participant.');
      }
    }

    const updated = await prisma.registration.update({
      where: { id: existing.id },
      data: {
        registrationStatus: nextStatus,
      },
      include: REGISTRATION_INCLUDE,
    });

    res.status(200).json({
      registration: serializeRegistration(updated),
    });
  } catch (err) {
    next(err);
  }
}

function offlineConfirmation(req, method, reference = '') {
  if (req.body?.offlineConfirmed !== true || !req.admin?.id) {
    throw new HttpError(400, 'Explicit confirmation of payment received is required.');
  }
  if (reference.length > 200) throw new HttpError(400, 'Payment reference must be 200 characters or fewer.');
  return { adminId: req.admin.id, method, reference, confirmedAt: new Date().toISOString() };
}

export async function createManualRegistration(req, res, next) {
  try {
    const prisma = getPrismaClient();

    const competitionId = req.body?.competitionId;
    if (!competitionId) {
      throw new HttpError(400, 'Competition is required.');
    }

    const competition = await prisma.competition.findUnique({
      where: { id: competitionId },
      include: {
        categories: {
          include: {
            groups: true,
          },
        },
      },
    });

    if (!competition) {
      throw new HttpError(404, 'Competition not found.');
    }

    if (competition.isCompleted) {
      throw new HttpError(
        400,
        'Cannot create manual registration for a completed competition.'
      );
    }

    if (competition.eventDate) {
      const eventDate = new Date(competition.eventDate);
      eventDate.setUTCHours(23, 59, 59, 999);
      if (new Date() > eventDate) {
        throw new HttpError(
          400,
          'Cannot create manual registration for a competition that has already taken place.'
        );
      }
    }

    const VALID_MANUAL_PAYMENT_METHODS = new Set([
      'CASH',
      'UPI',
      'OFFLINE',
      'ONLINE',
    ]);
    const rawMethod =
      typeof req.body?.paymentMethod === 'string'
        ? req.body.paymentMethod.trim().toUpperCase()
        : '';
    if (!VALID_MANUAL_PAYMENT_METHODS.has(rawMethod)) {
      throw new HttpError(
        400,
        'Invalid payment method. Expected Cash, UPI, Offline, or Online.'
      );
    }

    const validated = validatePublicRegistration(req.body, competition);

    const ageCheck = checkAgeEligibility(competition.ageEligibility, validated.age, competition.competitionType);
    if (!ageCheck.eligible) throw new HttpError(400, ageCheck.message);

    const targetCategory = competition.categories.find(
      (c) => c.id === validated.categoryId
    );
    if (!targetCategory) {
      throw new HttpError(
        400,
        'The selected category does not belong to this competition.'
      );
    }
    if (!categoryMatchesMeasurements(targetCategory, validated.weightKg, validated.heightCm) || !categoryMatchesGender(targetCategory, validated.gender)) {
      throw new HttpError(400, `Measurements do not fit ${targetCategory.name}. Select the matching category.`);
    }

    let targetGroup = null;
    if (validated.groupId) {
      targetGroup = (targetCategory.groups || []).find(
        (g) => g.id === validated.groupId
      );
      if (!targetGroup) {
        throw new HttpError(
          400,
          'The selected group does not belong to the chosen category.'
        );
      }
    }

    const isOnline = rawMethod === 'UPI' || rawMethod === 'ONLINE';
    const requestedTrunk = req.body.trunkNumber === '' || req.body.trunkNumber == null ? null : Number(req.body.trunkNumber);
    if (requestedTrunk !== null && (!Number.isInteger(requestedTrunk) || requestedTrunk < 1 || requestedTrunk > 99999)) {
      throw new HttpError(400, 'Trunk number must be a positive whole number.');
    }
    const details = checkoutDetails(validated, competition, targetCategory, targetGroup, {
      isManual: true, paymentMethod: isOnline ? 'UPI' : rawMethod,
    });

    if (isOnline) {
      const result = await startCheckoutSession(prisma, {
        details: { ...details, requestedTrunk }, adminId: req.admin.id,
        resumeId: typeof req.body.resumeRegistrationId === 'string' ? req.body.resumeRegistrationId : undefined,
        returnUrl: `${env.publicAppUrl.replace(/\/+$/, '')}/competitions/${encodeURIComponent(competition.slug)}?order_id={order_id}`,
      });
      const response = checkoutResponse(result);
      const checkoutOnly = req.body.checkoutOnly === true;
      let upiQr = null;
      if (!checkoutOnly && result.sessionId) {
        try {
          const qr = result.opened ? await createCashfreeUpiQr({ paymentSessionId: result.sessionId }) : null;
          upiQr = { ...qr, orderId: response.orderId, amount: Number(result.session.amount), paymentSessionId: result.sessionId };
        } catch {
          // An uncertain QR request may have reached Cashfree. Return its
          // checkout reference so staff can verify before trying again.
          response.cashfree.paymentSessionId = null;
        }
      }
      return res.status(201).json({
        ...response, upiQr, ended: result.ended === true, alreadyPaid: Boolean(result.registration),
        registration: serializeRegistration(response.registration),
      });
    }

    const reference = String(req.body.paymentReference || '').trim();
    const confirmation = offlineConfirmation(req, rawMethod, reference);
    const method = String(req.body.offlinePaymentMethod || rawMethod).trim();
    const claim = checkoutClaim(details);
    await closeCheckoutForOffline(prisma, details);
    const registration = await prisma.$transaction(async (tx) => {
      const latest = await lockCheckoutCompetition(tx, competition.id);
      if (latest.isCompleted || (latest.eventDate &&
          new Date().toISOString().slice(0, 10) > latest.eventDate.toISOString().slice(0, 10))) {
        throw new HttpError(409, 'This competition is no longer accepting registrations.');
      }
      const existing = await matchingRegistrations(tx, details);
      const checkout = await tx.checkoutSession.findUnique({ where: { claim } });
      if (existing.some((row) => isFinanciallyProtected(row) && row.paymentStatus !== 'REFUNDED')) {
        throw new HttpError(409, ALREADY_REGISTERED);
      }
      if (checkout || existing.some((row) => !isFinanciallyProtected(row) &&
          (row.payment?.cashfreeOrderId || row.payment?.previousOrders.length))) {
        throw new HttpError(409, CHECKOUT_PROCESSING);
      }
      await assertCheckoutCapacity(tx, latest);
      if (toPaisa(latest.registrationFee) === null) throw new HttpError(400, 'A valid payment amount is required.');
      if (requestedTrunk !== null) {
        const duplicate = await tx.registration.findFirst({
          where: { competitionId: competition.id, trunkNumber: requestedTrunk }, select: { id: true },
        });
        if (duplicate) throw new HttpError(409, 'This trunk number is already assigned.');
      }
      const confirmedAt = new Date(confirmation.confirmedAt);
      return tx.registration.create({
        data: {
          ...details, checkoutClaim: claim, registrationCode: generateRegistrationCode(), trunkNumber: requestedTrunk,
          registrationStatus: 'CONFIRMED', paymentStatus: 'PAID', paymentMethod: method,
          payment: { create: { amount: latest.registrationFee, currency: 'INR', status: 'PAID',
            paidAt: confirmedAt, verifiedAt: confirmedAt, verificationSource: 'ADMIN_OFFLINE', manualConfirmation: confirmation } },
        },
        include: REGISTRATION_INCLUDE,
      });
    });
    res.status(201).json({ registration: serializeRegistration(registration), upiQr: null, cashfree: null });
  } catch (err) {
    next(err);
  }
}

/**
 * Verify payment status with Cashfree for a registration.
 * Settles only successful transactions verified through the Cashfree API.
 */
export async function verifyRegistrationPayment(req, res, next) {
  try {
    const prisma = getPrismaClient();
    const registration = await prisma.registration.findUnique({
      where: { id: req.params.id },
      include: REGISTRATION_INCLUDE,
    });

    if (!registration) {
      const session = await prisma.checkoutSession.findUnique({
        where: { id: req.params.id }, include: { competition: true, category: true, group: true },
      });
      if (!session) return res.status(200).json({ isPaid: false, status: 'FAILED', ended: true });
      const checked = await inspectCheckoutSession(prisma, session, { source: 'CASHFREE_ADMIN_VERIFY' });
      return res.status(200).json({
        isPaid: Boolean(checked.registration), status: checked.registration ? 'PAID' : checked.status,
        retryAllowed: checked.retryAllowed === true, ended: checked.ended === true,
        registration: serializeRegistration(checkoutResponse(checked).registration),
      });
    }

    const result = registration.payment
      ? await verifyCashfreePayment(prisma, registration.payment.id, {
        source: 'CASHFREE_ADMIN_VERIFY', include: REGISTRATION_INCLUDE,
      })
      : { registration, verification: null };
    const latest = result.verification?.status || 'NO_CASHFREE_ORDER';
    res.status(200).json({
      isPaid: result.matchesStoredTransaction === true && publicPaymentStatus(result.registration) === 'PAID' &&
        !isManualPayment(result.registration.payment),
      status: latest,
      storedStatus: result.registration.paymentStatus,
      verification: result.verification,
      retryAllowed: Boolean(
        (result.canRecoverReservedOrder && result.registration.payment.verificationSource === MANUAL_ORDER_RESERVED) ||
        (result.canPay && (result.allEnded ||
          (result.currentOrder?.orderStatus === 'ACTIVE' && result.currentOrder.paymentSessionId)))
      ),
      registration: serializeRegistration(result.registration),
    });
  } catch (err) {
    next(err);
  }
}

export async function confirmOnSitePayment(req, res, next) {
  try {
    const confirmation = offlineConfirmation(req, 'ON_SITE',
      String(req.body.note || '').trim().replace(/\s+/g, ' '));
    const prisma = getPrismaClient();
    const snapshot = await prisma.registration.findUnique({ where: { id: req.params.id }, select: { competitionId: true } });
    if (!snapshot) throw new HttpError(404, 'Registration not found.');
    const registration = await prisma.$transaction(async (tx) => {
      await lockCheckoutCompetition(tx, snapshot.competitionId);
      const existing = await tx.payment.findUnique({ where: { registrationId: req.params.id } });
      if (existing) await tx.$queryRaw`SELECT id FROM payments WHERE id = ${existing.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${req.params.id} FOR UPDATE`;
      const current = await tx.registration.findUnique({
        where: { id: req.params.id },
        include: { ...REGISTRATION_INCLUDE, payment: { include: { previousOrders: true } } },
      });
      if (!current) throw new HttpError(404, 'Registration not found.');
      if (current.payment?.cashfreeOrderId || current.payment?.previousOrders.length) {
        throw new HttpError(409, 'This registration has a Cashfree order. Use Check Online to verify it.');
      }
      if (current.paymentStatus === 'PAID' && isManualPayment(current.payment) &&
          current.registrationStatus === 'CONFIRMED') return current;
      if (isCollectionBlocked(current)) {
        throw new HttpError(409, 'This registration cannot be confirmed offline.');
      }
      const claim = checkoutClaim(current);
      const otherRows = await matchingRegistrations(tx, current);
      const checkout = await tx.checkoutSession.findUnique({ where: { claim } });
      if (checkout || otherRows.some((row) => row.id !== current.id && (isFinanciallyProtected(row) ||
          row.payment?.cashfreeOrderId || row.payment?.previousOrders.length))) {
        throw new HttpError(409, CHECKOUT_PROCESSING);
      }
      const amount = current.payment?.amount ?? current.competition.registrationFee;
      if (toPaisa(amount) === null) throw new HttpError(400, 'A valid payment amount is required.');
      const confirmedAt = new Date(confirmation.confirmedAt);
      const data = { status: 'PAID', amount, currency: 'INR', cashfreePaymentId: null,
        paidAt: confirmedAt, verifiedAt: confirmedAt,
        verificationSource: 'ADMIN_ONSITE:' + confirmation.adminId, manualConfirmation: confirmation };
      await tx.payment.upsert({
        where: { registrationId: current.id },
        create: { registrationId: current.id, ...data },
        update: data,
      });
      return tx.registration.update({
        where: { id: current.id },
        data: { registrationStatus: 'CONFIRMED', paymentStatus: 'PAID', paymentMethod: 'ON_SITE', checkoutClaim: claim },
        include: REGISTRATION_INCLUDE,
      });
    });
    const serialized = serializeRegistration(registration);
    res.json({
      registration: { ...serialized, verifiedAt: registration.verifiedAt ? registration.verifiedAt.toISOString() : null },
      message: 'Offline payment confirmed.',
    });
  } catch (error) { next(error); }
}

/**
 * Export competition registration list in Excel (.xlsx) or CSV (.csv).
 * Exports all matching records respecting search, category, group, status, and source filters.
 */
export async function exportRegistrations(req, res, next) {
  try {
    const prisma = getPrismaClient();

    const format =
      typeof req.query.format === 'string'
        ? req.query.format.trim().toLowerCase()
        : 'xlsx';

    if (!['xlsx', 'csv'].includes(format)) {
      throw new HttpError(
        400,
        'Invalid export format. Expected xlsx or csv.'
      );
    }

    const competitionId =
      typeof req.query.competitionId === 'string'
        ? req.query.competitionId.trim()
        : '';
    const categoryId =
      typeof req.query.categoryId === 'string'
        ? req.query.categoryId.trim()
        : '';
    const groupId =
      typeof req.query.groupId === 'string' ? req.query.groupId.trim() : '';
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const source =
      typeof req.query.source === 'string'
        ? req.query.source.trim().toUpperCase()
        : 'ALL';

    const where = { ...CONFIRMED_PAID_WHERE };

    if (search) {
      where.OR = [
        { participantName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { mobileNumber: { contains: search, mode: 'insensitive' } },
        { registrationCode: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (competitionId) {
      where.competitionId = competitionId;
    }

    if (categoryId) {
      where.categoryId = categoryId;
    }

    if (groupId) {
      where.groupId = groupId;
    }

    if (source === 'ONLINE') {
      where.isManual = false;
    } else if (source === 'MANUAL') {
      where.isManual = true;
    }

    const [competition, registrations] = await Promise.all([
      competitionId
        ? prisma.competition.findUnique({
            where: { id: competitionId },
            select: { id: true, name: true, registrationFee: true },
          })
        : null,
      prisma.registration.findMany({
        where,
        include: REGISTRATION_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const compName = competition?.name || 'All_Competitions';
    const safeCompName = compName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateStr = new Date().toISOString().slice(0, 10);
    const sourceLabel = source === 'ONLINE' ? 'Online' : source === 'MANUAL' ? 'Manual' : 'All';
    const filename = `GOLD_BODY_ZONE_${safeCompName}_Registrations_${sourceLabel}_${dateStr}`;

    const options = {
      sourceFilter: sourceLabel,
      generatedAt: new Date(),
    };

    if (format === 'csv') {
      const buffer = generateRegistrationsCsv(competition, registrations, options);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}.csv"`
      );
      return res.status(200).send(buffer);
    }

    if (format === 'xlsx') {
      const buffer = await generateRegistrationsExcel(competition, registrations, options);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}.xlsx"`
      );
      return res.status(200).send(buffer);
    }
  } catch (err) {
    next(err);
  }
}
