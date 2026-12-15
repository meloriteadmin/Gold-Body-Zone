import { createHash, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { categoryMatchesGender, categoryMatchesMeasurements } from './categoryRules.js';
import { assertTrunkInCategoryRange } from './trunkRange.service.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import { HttpError } from '../utils/httpError.js';
import { generateRegistrationCode, validatePublicRegistration } from '../utils/registrationValidation.js';
import {
  createCashfreeOrder, createCheckoutStatusToken, fetchCashfreeOrderState,
  terminateCashfreeOrder, toPaisa, verifyCheckoutStatusToken,
} from './cashfree.service.js';

export const CHECKOUT_PROCESSING = 'We are verifying your payment. If money has been deducted, please do not pay again.';
export const CHECKOUT_FAILED = 'Payment was not completed. You have not been registered. Please try again.';
export const ALREADY_REGISTERED = 'You are already registered for this category and division.';
export const CHECKOUT_MAX_AGE = 30 * 60_000;
export const checkoutInclude = { competition: true, category: true, group: true };
export const settledInclude = { ...checkoutInclude, payment: true };

const lockOptions = { timeout: 45_000, maxWait: 15_000 };
const normalizeName = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const normalizeMobile = (mobile) => mobile.replace(/\D/g, '').slice(-10);
const orderIds = (session) => [session.orderId, ...session.priorOrderIds];

export function checkoutClaim(details) {
  return createHash('sha256').update(JSON.stringify([
    details.competitionId, details.categoryId, details.groupId || null,
    normalizeName(details.participantName), normalizeMobile(details.mobileNumber),
  ])).digest('hex');
}

export function checkoutAuthorized(session, token, orderId) {
  return orderIds(session).some((id) => (!orderId || id === orderId) &&
    verifyCheckoutStatusToken(token, session.id, id));
}

export function findCheckoutSession(prisma, orderId) {
  return prisma.checkoutSession.findFirst({
    where: { OR: [{ orderId }, { priorOrderIds: { has: orderId } }] }, include: checkoutInclude,
  });
}

export function checkoutDetails(input, competition, category, group, extra = {}) {
  const { participantName, email, mobileNumber, gender, age, heightCm, weightKg,
    district, representingType, gymName } = input;
  return {
    competitionId: competition.id, categoryId: category.id, groupId: group?.id ?? null,
    groupName: group?.name ?? null, participantName, email: email ?? null,
    mobileNumber, gender, age, heightCm: heightCm ?? null, weightKg: weightKg ?? null,
    district, representingType, gymName, ...extra,
  };
}

export async function lockCheckoutCompetition(tx, competitionId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${competitionId}))`;
  await tx.$queryRaw`SELECT id FROM competitions WHERE id = ${competitionId} FOR UPDATE`;
  return tx.competition.findUniqueOrThrow({ where: { id: competitionId } });
}

export async function matchingRegistrations(tx, details) {
  const rows = await tx.registration.findMany({
    where: {
      competitionId: details.competitionId, categoryId: details.categoryId, groupId: details.groupId,
      mobileNumber: { endsWith: normalizeMobile(details.mobileNumber) },
    },
    include: { payment: { include: { previousOrders: true, refunds: { select: { id: true } } } } },
  });
  return rows.filter((row) => normalizeName(row.participantName) === normalizeName(details.participantName));
}

export function isFinanciallyProtected(row) {
  return ['PAID', 'REFUNDED'].includes(row.paymentStatus) ||
    ['PAID', 'REFUNDED'].includes(row.payment?.status) ||
    Boolean(row.payment?.paidAt || row.payment?.verifiedAt || row.payment?.cashfreeConfirmedAt ||
      row.payment?.manualConfirmation || row.payment?.cashfreeVerification?.transactions?.length ||
      row.payment?.refunds?.length);
}

export async function assertCheckoutCapacity(tx, competition) {
  if (competition.maxParticipants == null) return;
  const registered = await tx.registration.count({
    where: { competitionId: competition.id, registrationStatus: { not: 'CANCELLED' } },
  });
  const reserved = await tx.checkoutSession.count({ where: { competitionId: competition.id } });
  if (registered + reserved >= competition.maxParticipants) {
    throw new HttpError(409, 'This competition has reached its maximum participant limit.');
  }
}

function view(session, status = 'PENDING') {
  return {
    id: session.id, ...session.details, registrationCode: null, registrationStatus: 'PENDING',
    paymentStatus: status, createdAt: session.createdAt,
    competition: session.competition, category: session.category, group: session.group,
    payment: { cashfreeOrderId: session.orderId, amount: session.amount, currency: 'INR', status },
  };
}

export function checkoutResponse({ session, registration, status = 'PENDING', sessionId = null,
  orderStatus = null, retryAllowed = false }, orderId = session.orderId) {
  return {
    registration: registration || view(session, status),
    orderId, orderStatus, retryAllowed,
    verified: registration?.payment?.cashfreeConfirmedAt != null && registration.payment.cashfreeOrderId === orderId,
    statusToken: createCheckoutStatusToken(session.id, orderId),
    cashfree: { configured: true, mode: env.cashfreeEnv, orderId: session.orderId, paymentSessionId: sessionId,
      retryAllowed, message: status === 'FAILED' ? CHECKOUT_FAILED : CHECKOUT_PROCESSING },
  };
}

function assertCheckoutOpen(competition, isManual) {
  const dayEnded = (date) => date && new Date().toISOString().slice(0, 10) > date.toISOString().slice(0, 10);
  if (competition.isCompleted || dayEnded(competition.eventDate) || (!isManual &&
    (!competition.isPublished || competition.isRegistrationClosed || dayEnded(competition.registrationDeadline)))) {
    throw new HttpError(409, 'This competition is no longer accepting registrations.');
  }
}

function assertCheckoutDivision(competition, category, group, details) {
  if (category?.competitionId !== competition.id || (details.groupId && group?.categoryId !== category.id)) {
    throw new HttpError(409, 'The category or division has changed. Please select it again.');
  }
  validatePublicRegistration(details, competition);
  const ageCheck = checkAgeEligibility(competition.ageEligibility, details.age, competition.competitionType);
  if (!ageCheck.eligible) throw new HttpError(400, ageCheck.message);
  if (!categoryMatchesGender(category, details.gender) ||
      !categoryMatchesMeasurements(category, details.weightKg, details.heightCm)) {
    throw new HttpError(409, 'The athlete no longer meets the requirements for this category.');
  }
}

async function settleCheckout(tx, session, evidence, source, transactions) {
  const time = new Date();
  const { legacyCode, legacyCreatedAt, legacyPaymentId, requestedTrunk, ...details } = session.details;
  let trunkNumber;
  if (requestedTrunk != null) {
    try {
      assertTrunkInCategoryRange(session.category, requestedTrunk);
      const taken = await tx.registration.findFirst({
        where: { competitionId: session.competitionId, trunkNumber: requestedTrunk }, select: { id: true },
      });
      if (!taken) trunkNumber = requestedTrunk;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      // A changed category range cannot invalidate a payment already received.
    }
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'cashfree:' + evidence.id}))`;
  const owner = await tx.payment.findUnique({ where: { cashfreePaymentId: evidence.id } });
  if (owner) throw new HttpError(409, 'Cashfree transaction ownership could not be verified.');
  const registration = await tx.registration.create({
    data: {
      ...details, id: session.id, checkoutClaim: session.claim, trunkNumber,
      registrationCode: legacyCode || generateRegistrationCode(),
      ...(legacyCreatedAt && { createdAt: new Date(legacyCreatedAt) }),
      registrationStatus: 'CONFIRMED', paymentStatus: 'PAID',
      payment: { create: {
        ...(legacyPaymentId && { id: legacyPaymentId }),
        amount: session.amount, currency: 'INR', status: 'PAID',
        cashfreeOrderId: evidence.orderId, cashfreePaymentId: evidence.id,
        cashfreeConfirmedAt: time, verifiedAt: time, verificationSource: source,
        paidAt: evidence.paidAt ? new Date(evidence.paidAt) : null,
        cashfreeCheckedAt: time,
        cashfreeVerification: {
          status: 'PAID', source, transactions,
          issues: transactions.length > 1 ? ['MULTIPLE_SUCCESSFUL_TRANSACTIONS'] : [],
        },
        previousOrders: { create: orderIds(session).filter((id) => id !== evidence.orderId).map((id) => ({ orderId: id })) },
      } },
    },
    include: settledInclude,
  });
  await tx.checkoutSession.delete({ where: { id: session.id } });
  return registration;
}

async function fetchStates(session) {
  const states = [];
  for (const orderId of orderIds(session)) {
    try {
      states.push(await fetchCashfreeOrderState(orderId));
    } catch (error) {
      states.push({ orderId, missing: error.cashfreeOrderMissing === true, transactions: [], canPay: false });
    }
  }
  return states;
}

function validOrder(session, state) {
  return state.orderAmount != null && state.orderAmount === toPaisa(session.amount) && !state.issues?.length;
}

async function inspectCheckout(tx, session, { source = 'CASHFREE_ORDER_VERIFY', close = false } = {}) {
  let states = await fetchStates(session);
  if (close && states.every((state) => validOrder(session, state) && state.canPay)) {
    for (const state of states) {
      if (state.orderStatus !== 'ACTIVE') continue;
      try {
        await terminateCashfreeOrder(state.orderId);
      } catch {
        // Read the authoritative state after an ambiguous or racing termination.
      }
    }
    states = await fetchStates(session);
  }

  const orderStatus = states[0].orderStatus ?? null;
  const transactions = states.flatMap((state) => validOrder(session, state)
    ? state.transactions.filter((item) => item.amount === toPaisa(session.amount) && item.currency === 'INR')
    : []);
  const uniqueTransactions = [...new Map(transactions.map((item) => [item.id, item])).values()];
  const transactionOwnershipAmbiguous = transactions.some((item) =>
    uniqueTransactions.find((unique) => unique.id === item.id)?.orderId !== item.orderId);
  if (uniqueTransactions.length && !transactionOwnershipAmbiguous) {
    const registration = await settleCheckout(tx, session, uniqueTransactions[0], source, uniqueTransactions);
    return { session, registration, orderStatus };
  }

  const payable = states.every((state) => state.canPay && validOrder(session, state));
  if (payable && states.every((state) => state.ended)) {
    await tx.checkoutSession.delete({ where: { id: session.id } });
    return { session, status: 'FAILED', orderStatus, ended: true };
  }
  await tx.checkoutSession.update({
    where: { id: session.id },
    data: { checkedAt: new Date(), ...(orderStatus && { reserved: false }) },
  });
  const sessionId = !close && payable && orderStatus === 'ACTIVE' &&
    states.slice(1).every((state) => state.ended) ? states[0].paymentSessionId : null;
  return {
    session, orderStatus, sessionId, retryAllowed: Boolean(sessionId || (session.reserved && session.returnUrl && states[0].missing &&
      Date.now() - session.createdAt.getTime() < CHECKOUT_MAX_AGE)),
    status: payable && states[0].nextStatus === 'FAILED' ? 'FAILED' : 'PENDING',
    missingReservation: session.reserved && states[0].missing && states.slice(1).every((state) => state.ended && state.canPay),
  };
}

export async function inspectCheckoutSession(prisma, session, options = {}) {
  return prisma.$transaction(async (tx) => {
    await lockCheckoutCompetition(tx, session.competitionId);
    const current = await tx.checkoutSession.findUnique({ where: { id: session.id }, include: checkoutInclude });
    if (current) return inspectCheckout(tx, current, options);
    const registration = await tx.registration.findUnique({ where: { id: session.id }, include: settledInclude });
    return registration ? { session, registration } : { session, status: 'FAILED', ended: true };
  }, lockOptions);
}

async function openStoredOrder(prisma, session, create = true) {
  return prisma.$transaction(async (tx) => {
    const competition = await lockCheckoutCompetition(tx, session.competitionId);
    const current = await tx.checkoutSession.findUnique({ where: { id: session.id }, include: checkoutInclude });
    if (!current) {
      const registration = await tx.registration.findUnique({ where: { id: session.id }, include: settledInclude });
      return registration ? { session, registration } : { session, status: 'FAILED', ended: true };
    }
    let result = current.checkedAt || !current.reserved || !create
      ? await inspectCheckout(tx, current)
      : { session: current, missingReservation: true };
    if (result.registration || result.ended) return result;

    assertCheckoutOpen(competition, Boolean(current.adminId));
    if (!create || !result.missingReservation || Date.now() - current.createdAt.getTime() >= CHECKOUT_MAX_AGE) return result;

    let opened = false;
    try {
      await createCashfreeOrder({
        orderId: current.orderId, idempotencyKey: current.id, amount: current.amount,
        customerId: current.id, customerName: current.details.participantName,
        customerEmail: current.details.email, customerPhone: current.details.mobileNumber,
        returnUrl: current.returnUrl, expiresAt: new Date(current.createdAt.getTime() + CHECKOUT_MAX_AGE),
      });
      opened = true;
    } catch {
      // Retain the reservation. The request may have committed at Cashfree.
    }
    result = await inspectCheckout(tx, current);
    return { ...result, opened };
  }, lockOptions);
}

export async function resumeCheckoutSession(prisma, session) {
  return openStoredOrder(prisma, session, !session.details.legacyCode);
}

export async function startCheckoutSession(prisma, {
  details, token, resumeId, adminId = null, returnUrl,
}) {
  if (!env.isCashfreeConfigured) throw new HttpError(503, 'Online payments are temporarily unavailable.');
  const claim = checkoutClaim(details);
  const reserved = await prisma.$transaction(async (tx) => {
    const competition = await lockCheckoutCompetition(tx, details.competitionId);
    const category = await tx.competitionCategory.findUnique({ where: { id: details.categoryId } });
    const group = details.groupId && await tx.categoryGroup.findUnique({ where: { id: details.groupId } });
    assertCheckoutDivision(competition, category, group, details);
    const legacy = await matchingRegistrations(tx, details);
    if (legacy.some((row) => isFinanciallyProtected(row) && row.paymentStatus !== 'REFUNDED')) {
      throw new HttpError(409, ALREADY_REGISTERED);
    }
    if (legacy.some((row) => !isFinanciallyProtected(row) && (row.payment?.cashfreeOrderId || row.payment?.previousOrders.length))) {
      throw new HttpError(409, CHECKOUT_PROCESSING);
    }

    const previous = resumeId && await tx.checkoutSession.findUnique({ where: { id: resumeId }, include: checkoutInclude });
    if (previous && previous.claim !== claim && previous.competitionId === competition.id &&
        previous.categoryId === details.categoryId && previous.groupId === details.groupId &&
        (checkoutAuthorized(previous, token) || adminId)) {
      const status = await inspectCheckout(tx, previous, { close: true });
      if (!status.ended) return { conflict: status.registration ? ALREADY_REGISTERED : CHECKOUT_PROCESSING };
    }

    const existing = await tx.checkoutSession.findUnique({ where: { claim }, include: checkoutInclude });
    if (existing) {
      const authorized = checkoutAuthorized(existing, token) ||
        (adminId && (adminId === existing.adminId || resumeId === existing.id));
      const same = Object.keys(details).every((field) => details[field] === existing.details[field]);
      if (authorized && same) return { session: existing };
      let status = await inspectCheckout(tx, existing);
      if (!status.ended && !status.registration &&
          (authorized || status.status === 'FAILED' || Date.now() - existing.createdAt.getTime() >= CHECKOUT_MAX_AGE)) {
        status = await inspectCheckout(tx, existing, { close: true });
      }
      if (!status.ended) return { conflict: status.registration ? ALREADY_REGISTERED : CHECKOUT_PROCESSING };
    }

    assertCheckoutOpen(competition, Boolean(adminId));
    if (details.requestedTrunk != null) {
      assertTrunkInCategoryRange(category, details.requestedTrunk);
      const taken = await tx.registration.findFirst({
        where: { competitionId: competition.id, trunkNumber: details.requestedTrunk }, select: { id: true },
      });
      if (taken) throw new HttpError(409, 'This trunk number is already assigned.');
    }
    await assertCheckoutCapacity(tx, competition);
    const amount = competition.registrationFee;
    if (toPaisa(amount) === null || toPaisa(amount) < 100) {
      throw new HttpError(400, 'Registration fee is not configured for online Cashfree payment.');
    }

    const id = randomUUID();
    return { session: await tx.checkoutSession.create({
      data: {
        id, claim, orderId: 'CF-' + id, competitionId: competition.id,
        categoryId: details.categoryId, groupId: details.groupId, details, amount, adminId, returnUrl,
      },
      include: checkoutInclude,
    }) };
  }, lockOptions);
  if (reserved.conflict) throw new HttpError(409, reserved.conflict);
  return resumeCheckoutSession(prisma, reserved.session);
}

export async function closeCheckoutForOffline(prisma, details) {
  const existing = await prisma.checkoutSession.findUnique({ where: { claim: checkoutClaim(details) }, include: checkoutInclude });
  if (!existing) return;
  const result = await inspectCheckoutSession(prisma, existing, { close: true });
  if (result.registration) throw new HttpError(409, ALREADY_REGISTERED);
  if (!result.ended) throw new HttpError(409, CHECKOUT_PROCESSING);
}
