import crypto from 'node:crypto';
import { findPaymentByOrder } from '../services/paymentLookup.service.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { categoryMatchesMeasurements } from '../services/categoryRules.js';
import {
  createCashfreeOrder,
  createCheckoutStatusToken,
  fetchCashfreeOrderState,
  toPaisa,
  verifyCheckoutStatusToken,
} from '../services/cashfree.service.js';
import {
  sendContactEnquiryEmail,
  sendRegistrationAcknowledgementEmail,
} from '../services/email.service.js';
import { publicPaymentStatus, verifyCashfreePayment } from '../services/paymentSettlement.service.js';
import { checkEnquiryRateLimit } from '../utils/enquiryRateLimiter.js';
import { HttpError } from '../utils/httpError.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import {
  generateRegistrationCode,
  validatePublicRegistration,
} from '../utils/registrationValidation.js';
import {
  serializeCompetition,
  serializePublicRegistration,
} from '../utils/serializers.js';

const PUBLIC_REG_INCLUDE = {
  competition: {
    select: {
      id: true,
      slug: true,
      name: true,
      competitionType: true,
      registrationFee: true,
      eventDate: true,
      venue: true,
      isPublished: true,
      isCompleted: true,
      isRegistrationClosed: true,
      registrationDeadline: true,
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
  payment: { include: { previousOrders: { orderBy: [{ createdAt: 'asc' }, { orderId: 'asc' }] } } },
};

function assertDeadlineOpen(registrationDeadline) {
  if (!registrationDeadline) return;
  const deadlineEnd = new Date(registrationDeadline);
  deadlineEnd.setUTCHours(23, 59, 59, 999);
  if (new Date() > deadlineEnd) {
    throw new HttpError(
      400,
      'Registration deadline for this competition has passed.'
    );
  }
}

function checkoutResponse(registration, { sessionId = null, retryAllowed = false, message = null } = {}) {
  const orderId = registration.payment?.cashfreeOrderId ||
    registration.payment?.previousOrders?.at(-1)?.orderId || null;
  return {
    registration,
    cashfree: { configured: env.isCashfreeConfigured, mode: env.cashfreeEnv,
      orderId, paymentSessionId: sessionId, retryAllowed, message },
    statusToken: createCheckoutStatusToken(registration.id, orderId || registration.id),
  };
}

async function initiatePaymentAttemptForRegistration(
  prisma,
  registration,
  { returnUrl: customReturnUrl, requestOrigin, noNewCheckout = false } = {}
) {
  const competition = registration.competition;
  if (publicPaymentStatus(registration) === 'PAID') return checkoutResponse(registration);
  if (registration.registrationStatus === 'CANCELLED' || registration.paymentStatus === 'REFUNDED') {
    throw new HttpError(409, 'This registration cannot start a new payment. Contact the organizer.');
  }

  if (!env.isCashfreeConfigured) {
    return checkoutResponse(registration, { message: 'Online payments are temporarily unavailable.' });
  }

  if (registration.paymentStatus === 'PAID' &&
      !registration.payment?.cashfreeOrderId && !registration.payment?.previousOrders.length) {
    return checkoutResponse(registration, { message: 'The organizer needs to verify this payment.' });
  }

  const feeNumber = Number(registration.payment?.amount ?? competition?.registrationFee ?? NaN);
  if (!Number.isFinite(feeNumber) || feeNumber <= 0) {
    throw new HttpError(400, 'Registration fee is not configured for online Cashfree payment.');
  }

  if (registration.payment?.cashfreeOrderId || registration.payment?.previousOrders.length) {
    const result = await verifyCashfreePayment(prisma, registration.payment.id, {
      source: 'CASHFREE_ORDER_VERIFY', include: PUBLIC_REG_INCLUDE,
    });
    const current = result.registration;
    if (publicPaymentStatus(current) === 'PAID' || current.paymentStatus === 'REFUNDED') {
      return checkoutResponse(current);
    }
    if (!result.canPay || noNewCheckout) {
      return checkoutResponse(current, { message: 'Payment is awaiting verification. If money was deducted, do not pay again.' });
    }
    if (result.currentOrder?.orderStatus === 'ACTIVE' && result.currentOrder.paymentSessionId) {
      return checkoutResponse(current, { sessionId: result.currentOrder.paymentSessionId, retryAllowed: true });
    }
    if (!result.allEnded) {
      return checkoutResponse(current, { message: 'Payment is awaiting verification. Check status shortly.' });
    }
    return renewExpiredOrder(prisma, current, { returnUrl: customReturnUrl, requestOrigin });
  }

  return createPaymentOrder(prisma, registration, { returnUrl: customReturnUrl, requestOrigin });
}

async function createPaymentOrder(prisma, registration, { returnUrl: customReturnUrl, requestOrigin } = {}) {
  const competition = registration.competition;
  const feeNumber = Number(registration.payment?.amount ?? competition?.registrationFee);
  const compRouteKey = encodeURIComponent(
    competition.slug || competition.id
  );
  const cleanAppBase = env.publicAppUrl.replace(/\/+$/, '');

  // One stable order and one Cashfree idempotency key per registration. A
  // timed-out API call can be retried without creating a second remote order.
  const orderId = registration.nextOrderId || `CF-${registration.id}`;

  let returnUrl = `${cleanAppBase}/competitions/${compRouteKey}?order_id={order_id}`;

  if (customReturnUrl && typeof customReturnUrl === 'string') {
    try {
      const parsed = new URL(customReturnUrl, cleanAppBase);
      // Strictly prevent participant return URLs from pointing to admin routes
      if (!parsed.pathname.startsWith('/admin')) {
        const searchParams = new URLSearchParams(parsed.search);
        searchParams.set('order_id', '{order_id}');
        searchParams.delete('status_token');
        searchParams.delete('statusToken');
        const rawSearch = searchParams
          .toString()
          .replace('%7Border_id%7D', '{order_id}');
        returnUrl = `${cleanAppBase}${parsed.pathname}${rawSearch ? `?${rawSearch}` : ''}`;
      }
    } catch {
      // Keep default returnUrl if invalid
    }
  }

  const reservation = await prisma.$transaction(async (tx) => {
    if (registration.payment) {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${registration.payment.id} FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${registration.id} FOR UPDATE`;
    const current = await tx.registration.findUnique({
      where: { id: registration.id }, include: PUBLIC_REG_INCLUDE,
    });
    if (!current) throw new HttpError(404, 'Registration not found.');
    if (current.paymentStatus === 'REFUNDED' || current.registrationStatus === 'CANCELLED') {
      throw new HttpError(409, 'This registration cannot start a new payment. Contact the organizer.');
    }
    if (current.payment?.cashfreeOrderId || current.paymentStatus === 'PAID') {
      return { current };
    }
    if (!registration.nextOrderId && current.payment?.previousOrders.length) return { current };

    let cfOrder;
    let needsVerification = false;
    try {
      cfOrder = await createCashfreeOrder({
        orderId,
        idempotencyKey: registration.nextIdempotencyKey || registration.id,
        amount: feeNumber,
        customerId: registration.registrationCode,
        customerName: current.participantName,
        customerEmail: current.email,
        customerPhone: current.mobileNumber,
        returnUrl,
      });
    } catch (createError) {
      // Cashfree may have created the order before our connection timed out.
      // Recover the same stable order ID, never issue a new one.
      const recovered = await fetchCashfreeOrderState(orderId).catch(() => null);
      if (!recovered || recovered.orderAmount !== toPaisa(feeNumber)) throw createError;
      needsVerification = true;
      cfOrder = {
        orderId: recovered.orderId,
        paymentSessionId: recovered.paymentSessionId,
      };
    }
    needsVerification ||= Boolean(cfOrder.orderStatus && cfOrder.orderStatus !== 'ACTIVE') || !cfOrder.paymentSessionId;
    if (cfOrder.orderId !== orderId) {
      throw new HttpError(502, 'Cashfree did not return the expected payment order. Please retry.');
    }
    await tx.payment.upsert({
      where: { registrationId: registration.id },
      create: {
        registrationId: registration.id, cashfreeOrderId: orderId,
        amount: feeNumber, currency: 'INR', status: 'PENDING',
        verificationSource: 'CASHFREE_ORDER_CREATE',
      },
      update: {
        cashfreeOrderId: orderId, amount: feeNumber, currency: 'INR',
        status: 'PENDING', verificationSource: 'CASHFREE_ORDER_CREATE',
      },
    });
    await tx.registration.update({
      where: { id: registration.id }, data: { paymentStatus: 'PENDING' },
    });
    return { cfOrder, needsVerification };
  }, { timeout: 45_000, maxWait: 20_000 });

  if (reservation.current) {
    return initiatePaymentAttemptForRegistration(prisma, reservation.current, {
      returnUrl: customReturnUrl, requestOrigin,
    });
  }
  const refreshed = await prisma.registration.findUnique({
    where: { id: registration.id }, include: PUBLIC_REG_INCLUDE,
  });

  // A timed-out create may have been recovered after Cashfree already recorded
  // an attempt. Recheck in that case before returning any checkout session.
  if (reservation.needsVerification && !registration.nextOrderId) {
    return initiatePaymentAttemptForRegistration(prisma, refreshed, {
      returnUrl: customReturnUrl, requestOrigin,
    });
  }
  if (reservation.needsVerification) return { needsVerification: true, registration: refreshed };
  return checkoutResponse(refreshed, { sessionId: reservation.cfOrder.paymentSessionId, retryAllowed: true });
}

async function renewExpiredOrder(prisma, registration, options) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${registration.payment.id} FOR UPDATE`;
    const current = await tx.registration.findUnique({ where: { id: registration.id }, include: PUBLIC_REG_INCLUDE });
    const currentOrderId = current.payment.cashfreeOrderId;
    if (currentOrderId !== registration.payment.cashfreeOrderId ||
        ['PAID', 'REFUNDED'].includes(current.paymentStatus) || current.registrationStatus === 'CANCELLED') {
      return { current };
    }
    if (currentOrderId) {
      const state = await fetchCashfreeOrderState(currentOrderId);
      if (!state.canPay || !state.ended) return { current, payBlocked: true };
      await tx.paymentOrder.upsert({ where: { orderId: currentOrderId },
        create: { orderId: currentOrderId, paymentId: current.payment.id }, update: {} });
      await tx.payment.update({ where: { id: current.payment.id }, data: { cashfreeOrderId: null } });
    }

    const oldOrder = currentOrderId || current.payment.previousOrders.at(-1)?.orderId;
    current.payment.cashfreeOrderId = null;
    const hex = crypto.createHash('sha256').update(oldOrder).digest('hex');
    current.nextIdempotencyKey = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
    current.nextOrderId = `CF-${current.nextIdempotencyKey}`;
    const adapter = { ...tx, $transaction: (fn) => fn(tx) };
    return { response: await createPaymentOrder(adapter, current, options) };
  }, { timeout: 60_000, maxWait: 20_000 });
  if (result.response?.needsVerification) {
    return initiatePaymentAttemptForRegistration(prisma, result.response.registration, options);
  }
  return result.response || initiatePaymentAttemptForRegistration(prisma, result.current, {
    ...options, noNewCheckout: result.payBlocked,
  });
}

export async function listPublishedCompetitions(_req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const prisma = getPrismaClient();
    const competitions = await prisma.competition.findMany({
      where: { isPublished: true, isCompleted: false },
      include: {
        categories: {
          orderBy: { sortOrder: 'asc' },
          include: {
            groups: { orderBy: { sortOrder: 'asc' } },
          },
        },
      },
      orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
    });

    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      competitions: competitions.map((comp) =>
        serializeCompetition(comp, { filterIneligible: true })
      ),
    });
  } catch (err) {
    next(err);
  }
}

export async function getPublishedCompetition(req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const prisma = getPrismaClient();
    const lookup = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const competition = await prisma.competition.findFirst({
      where: {
        isPublished: true,
        OR: [
          { id: lookup },
          { slug: lookup },
          { slug: lookup.toLowerCase() },
        ],
      },
      include: {
        categories: {
          orderBy: { sortOrder: 'asc' },
          include: {
            groups: { orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    });

    if (!competition) {
      throw new HttpError(404, 'Competition not found.');
    }

    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      competition: serializeCompetition(competition, { filterIneligible: true }),
    });
  } catch (err) {
    next(err);
  }
}

export async function createPublicRegistration(req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const competitionId = req.body?.competitionId;
    if (!competitionId) {
      throw new HttpError(400, 'Competition is required.');
    }

    const prisma = getPrismaClient();
    const competition = await prisma.competition.findFirst({
      where: {
        id: competitionId,
        isPublished: true,
      },
      include: {
        categories: {
          include: {
            groups: true,
          },
        },
      },
    });

    if (!competition) {
      throw new HttpError(
        404,
        'Published competition not found for registration.'
      );
    }

    if (competition.isCompleted) {
      throw new HttpError(
        400,
        'This competition has concluded and is no longer accepting new registrations.'
      );
    }

    if (competition.eventDate) {
      const eventDate = new Date(competition.eventDate);
      eventDate.setUTCHours(23, 59, 59, 999);
      if (new Date() > eventDate) {
        throw new HttpError(
          400,
          'This competition has already taken place. Registrations are closed.'
        );
      }
    }

    if (competition.isRegistrationClosed) {
      throw new HttpError(
        400,
        'Registrations for this competition have been closed by the organizer.'
      );
    }

    assertDeadlineOpen(competition.registrationDeadline);

    const input = validatePublicRegistration(req.body, competition);

    if (!input.categoryId && competition.competitionType === 'Masters' && competition.categories.length > 0) {
      input.categoryId = competition.categories[0].id;
    }

    const category = competition.categories.find(
      (cat) => cat.id === input.categoryId
    );
    if (!category) {
      throw new HttpError(
        400,
        'Selected category does not belong to this competition.'
      );
    }
    if (!categoryMatchesMeasurements(category, input.weightKg, input.heightCm)) {
      throw new HttpError(400, `Measurements do not fit ${category.name}. Select the matching category.`);
    }

    let resolvedGroup = null;
    if (input.groupId) {
      resolvedGroup = (category.groups || []).find((g) => g.id === input.groupId);
      if (!resolvedGroup) {
        throw new HttpError(
          400,
          'Selected group/division does not belong to this category.'
        );
      }
    }

    if (
      (competition.genderEligibility === 'MALE_ONLY' ||
        ['Bodybuilding', "Men's Physique", 'Masters'].includes(
          competition.competitionType
        )) &&
      (input.gender !== 'MALE' || category.gender === 'FEMALE')
    ) {
      throw new HttpError(
        400,
        'This competition is restricted to Male participants.'
      );
    }

    if (
      (competition.genderEligibility === 'FEMALE_ONLY' ||
        competition.competitionType === "Women's Competition") &&
      (input.gender !== 'FEMALE' || category.gender === 'MALE')
    ) {
      throw new HttpError(
        400,
        'This competition is restricted to Female participants.'
      );
    }

    if (category.gender === 'MALE' && input.gender !== 'MALE') {
      throw new HttpError(
        400,
        `Category "${category.name}" is restricted to Male participants.`
      );
    }

    if (category.gender === 'FEMALE' && input.gender !== 'FEMALE') {
      throw new HttpError(
        400,
        `Category "${category.name}" is restricted to Female participants.`
      );
    }

    const ageCheck = checkAgeEligibility(competition.ageEligibility, input.age, competition.competitionType);
    if (!ageCheck.eligible) throw new HttpError(400, ageCheck.message);

    const phone = input.mobileNumber.replace(/\D/g, '').slice(-10);
    const newEntryId = req.body?.newEntryId;
    if (newEntryId !== undefined && (typeof newEntryId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(newEntryId))) {
      throw new HttpError(400, 'Invalid new registration request. Reload the form and try again.');
    }
    const sameText = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() ===
      String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const matchesEntry = (entry) =>
      entry.categoryId === category.id && (entry.groupId || null) === (resolvedGroup?.id || null) &&
      sameText(entry.participantName, input.participantName) &&
      String(entry.mobileNumber || '').replace(/\D/g, '').slice(-10) === phone &&
      sameText(entry.district, input.district) && entry.age === input.age &&
      entry.gender === input.gender && sameText(entry.gymName, input.gymName);
    const canResume = (entry) => entry.registrationStatus !== 'CANCELLED' && entry.paymentStatus !== 'REFUNDED';

    const { registrationRecord, reused } = await prisma.$transaction(async (tx) => {
      // Serialize capacity checks and simultaneous replays without imposing a phone limit.
      await tx.$queryRaw`SELECT id FROM competitions WHERE id = ${competition.id} FOR UPDATE`;
      const candidates = newEntryId
        ? await tx.registration.findMany({ where: { id: newEntryId, competitionId: competition.id }, include: PUBLIC_REG_INCLUDE })
        : await tx.registration.findMany({
          where: { competitionId: competition.id, mobileNumber: { endsWith: phone } },
          include: PUBLIC_REG_INCLUDE, orderBy: { createdAt: 'desc' },
        });
      const matches = candidates.filter((entry) => matchesEntry(entry) && canResume(entry));
      const token = req.body?.statusToken;
      const authorized = matches.find((entry) => verifyCheckoutStatusToken(token, entry.id, entry.id) ||
        (entry.payment?.cashfreeOrderId && verifyCheckoutStatusToken(token, entry.id, entry.payment.cashfreeOrderId)) ||
        entry.payment?.previousOrders.some(({ orderId }) => verifyCheckoutStatusToken(token, entry.id, orderId)));
      const existing = authorized || (matches.length === 1 ? matches[0] : null);
      if (existing) return { registrationRecord: existing, reused: true };
      if ((newEntryId && candidates.length) || matches.length > 1) {
        throw new HttpError(409, 'Use your original checkout to check your payment. If you need help with your registration, contact the organizer.');
      }

      if (competition.maxParticipants !== null) {
        const activeCount = await tx.registration.count({
          where: {
            competitionId: competition.id,
            registrationStatus: { not: 'CANCELLED' },
          },
        });
        if (activeCount >= competition.maxParticipants) {
          throw new HttpError(
            409,
            'This competition has reached its maximum participant limit.'
          );
        }
      }

      const created = await tx.registration.create({
        data: {
          ...(newEntryId ? { id: newEntryId } : {}),
          registrationCode: generateRegistrationCode(),
          competitionId: competition.id,
          categoryId: category.id,
          groupId: resolvedGroup ? resolvedGroup.id : null,
          groupName: resolvedGroup ? resolvedGroup.name : null,
          participantName: input.participantName,
          email: newEntryId ? null : input.email,
          mobileNumber: input.mobileNumber,
          gender: input.gender,
          age: input.age,
          heightCm: input.heightCm,
          weightKg: input.weightKg,
          district: input.district,
          representingType: input.representingType,
          gymName: input.gymName,
          registrationStatus: 'PENDING',
          paymentStatus: 'PENDING',
        },
        include: PUBLIC_REG_INCLUDE,
      });
      return { registrationRecord: created, reused: false };
    });

    const paymentInit = publicPaymentStatus(registrationRecord) === 'PAID'
      ? checkoutResponse(registrationRecord)
      : await initiatePaymentAttemptForRegistration(prisma, registrationRecord, {
          returnUrl: req.body?.returnUrl, requestOrigin: req.headers?.origin,
        });

    if (!reused && registrationRecord.email) sendRegistrationAcknowledgementEmail(registrationRecord.id).catch(
      (emailErr) => {
        console.error(
          `[email] Async acknowledgement email failed for registration ${registrationRecord.id}:`,
          emailErr?.message || emailErr
        );
      }
    );

    res.status(reused ? 200 : 201).json({
      reusedPendingRegistration: reused,
      alreadyPaid: publicPaymentStatus(paymentInit.registration) === 'PAID',
      registration: serializePublicRegistration(paymentInit.registration),
      cashfree: paymentInit.cashfree,
      statusToken: paymentInit.statusToken,
      acknowledgementEmail: { queued: !reused && Boolean(registrationRecord.email) },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      next(
        new HttpError(
          409,
          'This candidate is already registered for this competition.'
        )
      );
      return;
    }
    next(err);
  }
}

export async function retryRegistrationPayment(req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const prisma = getPrismaClient();
    const registration = await prisma.registration.findUnique({
      where: { id: req.params.id },
      include: PUBLIC_REG_INCLUDE,
    });

    if (!registration || !registration.competition?.isPublished) {
      throw new HttpError(404, 'Registration not found.');
    }

    if (registration.paymentStatus === 'REFUNDED' || registration.registrationStatus === 'CANCELLED') {
      throw new HttpError(409, 'This registration is cancelled or refunded. Contact the organizer for a new payment.');
    }

    if (registration.competition?.isCompleted) {
      throw new HttpError(
        400,
        'This competition has concluded. Payments are no longer accepted.'
      );
    }

    if (registration.competition?.eventDate) {
      const eventDate = new Date(registration.competition.eventDate);
      eventDate.setUTCHours(23, 59, 59, 999);
      if (new Date() > eventDate) {
        throw new HttpError(
          400,
          'This competition has already taken place. Payments are no longer accepted.'
        );
      }
    }

    if (registration.competition?.isRegistrationClosed) {
      throw new HttpError(
        400,
        'Registrations for this competition have been closed. Payments are no longer accepted.'
      );
    }

    if (registration.competition?.registrationDeadline) {
      const deadline = new Date(registration.competition.registrationDeadline);
      deadline.setUTCHours(23, 59, 59, 999);
      if (new Date() > deadline) {
        throw new HttpError(
          400,
          'Registration deadline has passed. Payments are no longer accepted.'
        );
      }
    }

    const bodyToken = req.body?.statusToken;
    const orderIds = [registration.id, registration.payment?.cashfreeOrderId,
      ...(registration.payment?.previousOrders || []).map(({ orderId }) => orderId)].filter(Boolean);
    const tokenAuthorized = orderIds.some((id) => verifyCheckoutStatusToken(bodyToken, registration.id, id));

    if (!tokenAuthorized) {
      throw new HttpError(
        403,
        'Invalid checkout session to retry payment.'
      );
    }

    if (publicPaymentStatus(registration) === 'PAID') {
      const paid = checkoutResponse(registration);
      return res.status(200).json({ ...paid, alreadyPaid: true, registration: serializePublicRegistration(registration) });
    }

    const paymentInit = await initiatePaymentAttemptForRegistration(
      prisma,
      registration,
      {
        returnUrl: req.body?.returnUrl,
        requestOrigin: req.headers?.origin,
      }
    );

    return res.status(200).json({
      alreadyPaid: publicPaymentStatus(paymentInit.registration) === 'PAID',
      registration: serializePublicRegistration(paymentInit.registration),
      cashfree: paymentInit.cashfree,
      statusToken: paymentInit.statusToken,
    });
  } catch (err) {
    next(err);
  }
}

export async function verifyPublicOrderPayment(req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const orderId =
      typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const statusToken = req.body?.statusToken;

    if (!orderId) {
      throw new HttpError(400, 'Cashfree orderId is required for verification.');
    }

    const prisma = getPrismaClient();
    const paymentRecord = await findPaymentByOrder(prisma, orderId, {
      include: {
        registration: {
          include: PUBLIC_REG_INCLUDE,
        },
      },
    });

    if (!paymentRecord) {
      throw new HttpError(404, 'Matching payment order not found.');
    }

    const effectiveToken = statusToken || req.body?.status_token;

    const tokenAuthorized = verifyCheckoutStatusToken(
      effectiveToken,
      paymentRecord.registrationId,
      orderId
    );
    if (!tokenAuthorized) {
      throw new HttpError(
        403,
        'Unable to verify this payment without an authorized session.'
      );
    }

    if (!env.isCashfreeConfigured) {
      throw new HttpError(
        503,
        'Cashfree payment verification credentials are not configured yet.'
      );
    }

    const result = await verifyCashfreePayment(prisma, paymentRecord.id, {
      source: 'CASHFREE_ORDER_VERIFY', include: PUBLIC_REG_INCLUDE,
    });
    const registration = serializePublicRegistration(result.registration);
    res.status(200).json({
      orderId,
      verified: registration.payment?.confirmationType === 'CASHFREE' && registration.payment.cashfreeOrderId === orderId,
      orderStatus: result.verification?.orders.find((order) => order.orderId === orderId)?.orderStatus || null,
      retryAllowed: result.canPay && (result.allEnded ||
        (result.currentOrder?.orderStatus === 'ACTIVE' && Boolean(result.currentOrder.paymentSessionId))),
      registration,
      statusToken: createCheckoutStatusToken(registration.id, orderId),
    });
  } catch (err) {
    next(err);
  }
}

export async function checkCompetitionRegistration(req, res, next) {
  try {
    if (!env.isDatabaseConfigured) {
      throw new HttpError(503, 'Database is not configured yet.');
    }

    const prisma = getPrismaClient();
    const lookup = typeof req.params.id === 'string' ? req.params.id.trim() : '';

    const competition = await prisma.competition.findFirst({
      where: {
        isPublished: true,
        OR: [
          { id: lookup },
          { slug: lookup },
          { slug: lookup.toLowerCase() },
        ],
      },
      select: { id: true, name: true, isPublished: true },
    });

    if (!competition) {
      throw new HttpError(404, 'Competition not found.');
    }

    const email = String(req.body?.email || req.query.email || '')
      .trim()
      .toLowerCase();
    const statusToken = req.body?.statusToken || req.query.statusToken;

    if (!email) {
      return res.status(200).json({
        registered: false,
        registration: null,
      });
    }

    const registration = await prisma.registration.findFirst({
      where: {
        competitionId: competition.id,
        email,
        registrationStatus: { not: 'CANCELLED' },
      },
      include: PUBLIC_REG_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });

    if (!registration) {
      return res.status(200).json({
        registered: false,
        registration: null,
      });
    }

    const ids = [registration.id, registration.payment?.cashfreeOrderId,
      ...(registration.payment?.previousOrders || []).map(({ orderId }) => orderId)].filter(Boolean);
    if (!ids.some((id) => verifyCheckoutStatusToken(statusToken, registration.id, id))) {
      return res.status(200).json({ registered: false, registration: null });
    }

    const hasCashfreeOrders = ids.length > 1;
    const result = hasCashfreeOrders && env.isCashfreeConfigured
      ? await verifyCashfreePayment(prisma, registration.payment.id, {
        source: 'CASHFREE_ORDER_VERIFY', include: PUBLIC_REG_INCLUDE,
      })
      : { registration, canPay: !hasCashfreeOrders, allEnded: !hasCashfreeOrders };
    const updated = result.registration;
    const checkout = checkoutResponse(updated);
    const isPaid = publicPaymentStatus(updated) === 'PAID' && updated.registrationStatus === 'CONFIRMED';

    return res.status(200).json({
      registered: true,
      isPaid,
      canRetryPayment: env.isCashfreeConfigured && result.canPay &&
        !['PAID', 'REFUNDED'].includes(updated.paymentStatus) && updated.registrationStatus !== 'CANCELLED' &&
        (result.allEnded || (result.currentOrder?.orderStatus === 'ACTIVE' && Boolean(result.currentOrder.paymentSessionId))),
      registration: serializePublicRegistration(updated),
      statusToken: checkout.statusToken,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handles public website contact enquiries.
 * Validates, sanitizes input, applies spam protection (honeypot + rate limiter),
 * and dispatches notification email to bodyzone82@gmail.com.
 */
export async function submitContactEnquiry(req, res, next) {
  try {
    const { name, email, phone, subject, message, hp_website } = req.body || {};

    // 1. Honeypot check (hidden field to trap automated bots)
    if (hp_website) {
      return res.status(400).json({
        success: false,
        message: 'Spam submission detected.',
      });
    }

    // 2. In-memory Rate Limiting per client IP
    const clientIp =
      req.ip ||
      req.headers['x-forwarded-for'] ||
      req.socket?.remoteAddress ||
      'unknown';
    checkEnquiryRateLimit(clientIp);

    // 3. Validation & Sanitization
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    const trimmedEmail = typeof email === 'string' ? email.trim() : '';
    const trimmedPhone = typeof phone === 'string' ? phone.trim() : '';
    const trimmedSubject = typeof subject === 'string' ? subject.trim() : '';
    const trimmedMessage = typeof message === 'string' ? message.trim() : '';

    if (!trimmedName || trimmedName.length < 2 || trimmedName.length > 100) {
      throw new HttpError(
        400,
        'Please enter your full name (2 to 100 characters).'
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!trimmedEmail || !emailRegex.test(trimmedEmail) || trimmedEmail.length > 150) {
      throw new HttpError(400, 'Please enter a valid email address.');
    }

    const phoneDigits = trimmedPhone.replace(/\D/g, '');
    if (!trimmedPhone || phoneDigits.length < 10 || phoneDigits.length > 15) {
      throw new HttpError(
        400,
        'Please enter a valid phone number with at least 10 digits.'
      );
    }

    if (!trimmedSubject || trimmedSubject.length < 3 || trimmedSubject.length > 150) {
      throw new HttpError(
        400,
        'Please enter a subject (3 to 150 characters).'
      );
    }

    if (!trimmedMessage || trimmedMessage.length < 10 || trimmedMessage.length > 3000) {
      throw new HttpError(
        400,
        'Please enter a message (10 to 3000 characters).'
      );
    }

    // 4. Send email notification to bodyzone82@gmail.com
    const result = await sendContactEnquiryEmail({
      name: trimmedName,
      email: trimmedEmail,
      phone: trimmedPhone,
      subject: trimmedSubject,
      message: trimmedMessage,
    });

    if (!result.sent) {
      if (result.reason === 'EMAIL_NOT_CONFIGURED') {
        throw new HttpError(503, result.message);
      }
      throw new HttpError(
        500,
        result.message || 'Failed to deliver enquiry email.'
      );
    }

    return res.status(200).json({
      success: true,
      message:
        'Thank you! Your enquiry has been received and our team will get in touch with you shortly.',
    });
  } catch (err) {
    next(err);
  }
}
