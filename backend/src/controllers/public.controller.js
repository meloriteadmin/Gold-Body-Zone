import { findPaymentByOrder } from '../services/paymentLookup.service.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { categoryMatchesMeasurements } from '../services/categoryRules.js';
import {
  PUBLIC_ORDER_RESERVED,
  cashfreeIdempotencyKey,
  createCashfreeOrder,
  createCheckoutStatusToken,
  fetchCashfreeOrderState,
  toPaisa,
  verifyCheckoutStatusToken,
} from '../services/cashfree.service.js';
import { isCollectionBlocked, publicPaymentStatus, verifyCashfreePayment } from '../services/paymentSettlement.service.js';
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

function canRecoverPublicOrder(result) {
  return result.canRecoverReservedOrder &&
    result.registration.payment.verificationSource === PUBLIC_ORDER_RESERVED;
}

function canRetryPublicOrder(result) {
  return canRecoverPublicOrder(result) || (result.canPay &&
    (result.allEnded || (result.currentOrder?.orderStatus === 'ACTIVE' && Boolean(result.currentOrder.paymentSessionId))));
}

async function initiatePaymentAttemptForRegistration(prisma, registration, options = {}) {
  if (publicPaymentStatus(registration) === 'PAID') return checkoutResponse(registration);
  if (!env.isCashfreeConfigured) {
    return checkoutResponse(registration, { message: 'Online payments are temporarily unavailable.' });
  }

  if (registration.payment?.cashfreeOrderId || registration.payment?.previousOrders.length) {
    return checkPublicCheckout(prisma, registration, options);
  }
  if (isCollectionBlocked(registration)) {
    return checkoutResponse(registration, { message: 'The organizer needs to verify this payment.' });
  }
  return createPublicOrder(prisma, registration, options);
}

async function checkPublicCheckout(prisma, registration, options, allowOrderCreation = true) {
  const result = await verifyCashfreePayment(prisma, registration.payment.id, {
    source: 'CASHFREE_ORDER_VERIFY', include: PUBLIC_REG_INCLUDE,
  });
  const current = result.registration;
  if (isCollectionBlocked(current)) return checkoutResponse(current);
  if (result.canPay && result.currentOrder?.orderStatus === 'ACTIVE' && result.currentOrder.paymentSessionId) {
    return checkoutResponse(current, { sessionId: result.currentOrder.paymentSessionId, retryAllowed: true });
  }
  if (allowOrderCreation && canRetryPublicOrder(result)) {
    return createPublicOrder(prisma, current, options, result);
  }
  return checkoutResponse(current, {
    retryAllowed: canRetryPublicOrder(result),
    message: 'Payment is awaiting verification. If money was deducted, do not pay again.',
  });
}

function cashfreeReturnUrl(competition, customReturnUrl) {
  const appBase = env.publicAppUrl.replace(/\/+$/, '');
  const routeKey = encodeURIComponent(competition.slug || competition.id);
  const defaultUrl = `${appBase}/competitions/${routeKey}?order_id={order_id}`;
  if (typeof customReturnUrl !== 'string') return defaultUrl;

  try {
    const parsed = new URL(customReturnUrl, appBase);
    if (parsed.pathname.startsWith('/admin')) return defaultUrl;
    parsed.searchParams.set('order_id', '{order_id}');
    parsed.searchParams.delete('status_token');
    parsed.searchParams.delete('statusToken');
    const search = parsed.searchParams.toString().replace('%7Border_id%7D', '{order_id}');
    return `${appBase}${parsed.pathname}?${search}`;
  } catch {
    return defaultUrl;
  }
}

async function createPublicOrder(prisma, registration, options, checked = null) {
  const reservation = await prisma.$transaction(async (tx) => {
    if (registration.payment) {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${registration.payment.id} FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${registration.id} FOR UPDATE`;
    const current = await tx.registration.findUnique({
      where: { id: registration.id }, include: PUBLIC_REG_INCLUDE,
    });
    if (!current) throw new HttpError(404, 'Registration not found.');
    if (isCollectionBlocked(current)) return current;

    const payment = current.payment;
    const currentOrderId = payment?.cashfreeOrderId;
    const previousOrderIds = payment?.previousOrders.map(({ orderId }) => orderId) || [];
    const sameReservation = currentOrderId === registration.payment?.cashfreeOrderId &&
      payment?.id === registration.payment?.id;
    const recover = checked && canRecoverPublicOrder(checked) &&
      payment?.verificationSource === PUBLIC_ORDER_RESERVED;
    if (!sameReservation || ((currentOrderId || previousOrderIds.length) && !checked)) return current;

    const amount = payment?.amount ?? current.competition.registrationFee;
    const currency = payment?.currency || 'INR';
    const expectedAmount = toPaisa(amount);
    if (expectedAmount === null || expectedAmount < 100 || currency !== 'INR') {
      throw new HttpError(400, 'Registration fee is not configured for online Cashfree payment.');
    }

    if (checked && !recover) {
      // Recheck under the payment lock before retiring the existing order.
      const orderIds = [...new Set([currentOrderId, ...previousOrderIds].filter(Boolean))];
      const states = await Promise.all(orderIds.map(fetchCashfreeOrderState)).catch(() => []);
      if (states.length !== orderIds.length ||
          states.some((state) => !state.canPay || !state.ended || state.orderAmount !== expectedAmount)) {
        return current;
      }
    }

    const lastOrderId = currentOrderId || previousOrderIds.at(-1);
    const orderId = recover ? currentOrderId
      : lastOrderId ? `CF-${cashfreeIdempotencyKey(lastOrderId)}` : `CF-${current.id}`;
    // Public order IDs encode the key. Recovering a reservation sends the same
    // order ID and key even if the first request timed out on both API calls.
    const idempotencyKey = orderId.slice(3);
    if (currentOrderId && orderId !== currentOrderId) {
      await tx.paymentOrder.upsert({
        where: { orderId: currentOrderId },
        create: { orderId: currentOrderId, paymentId: payment.id },
        update: {},
      });
    }

    let source = PUBLIC_ORDER_RESERVED;
    try {
      await createCashfreeOrder({
        orderId, idempotencyKey, amount,
        customerId: current.registrationCode,
        customerName: current.participantName,
        customerEmail: current.email,
        customerPhone: current.mobileNumber,
        returnUrl: cashfreeReturnUrl(current.competition, options.returnUrl),
      });
      source = 'CASHFREE_ORDER_CREATE';
    } catch {
      // Persist the reservation even when Cashfree gave no usable response.
      // After commit, the verification lookup can safely recover this exact order.
    }
    const data = { cashfreeOrderId: orderId, amount, currency, status: 'PENDING', verificationSource: source };
    await tx.payment.upsert({
      where: { registrationId: current.id },
      create: { registrationId: current.id, ...data },
      update: data,
    });
    return tx.registration.update({
      where: { id: current.id }, data: { paymentStatus: 'PENDING' }, include: PUBLIC_REG_INCLUDE,
    });
  }, { timeout: 45_000, maxWait: 20_000 });

  return reservation.payment?.cashfreeOrderId
    ? checkPublicCheckout(prisma, reservation, options, false)
    : checkoutResponse(reservation);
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
    const sameText = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() ===
      String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const sameParticipantAndDivision = (entry) =>
      entry.categoryId === category.id && (entry.groupId || null) === (resolvedGroup?.id || null) &&
      sameText(entry.participantName, input.participantName) &&
      String(entry.mobileNumber || '').replace(/\D/g, '').slice(-10) === phone;
    const matchesDetails = (entry) =>
      sameText(entry.district, input.district) && entry.age === input.age &&
      entry.gender === input.gender && sameText(entry.gymName, input.gymName);
    const canResume = (entry) => entry.registrationStatus !== 'CANCELLED' && entry.paymentStatus !== 'REFUNDED';

    const { registrationRecord, reused } = await prisma.$transaction(async (tx) => {
      // Serialize capacity checks and simultaneous replays without imposing a phone limit.
      await tx.$queryRaw`SELECT id FROM competitions WHERE id = ${competition.id} FOR UPDATE`;
      const candidates = (await tx.registration.findMany({
        where: { competitionId: competition.id, mobileNumber: { endsWith: phone } },
        include: PUBLIC_REG_INCLUDE, orderBy: { createdAt: 'desc' },
      })).filter(sameParticipantAndDivision);
      const resumable = candidates.filter(canResume);
      const token = req.body?.statusToken;
      const authorized = resumable.find((entry) => verifyCheckoutStatusToken(token, entry.id, entry.id) ||
        (entry.payment?.cashfreeOrderId && verifyCheckoutStatusToken(token, entry.id, entry.payment.cashfreeOrderId)) ||
        entry.payment?.previousOrders.some(({ orderId }) => verifyCheckoutStatusToken(token, entry.id, orderId)));
      const existing = authorized || (resumable.length === 1 && matchesDetails(resumable[0]) ? resumable[0] : null);
      if (existing) return { registrationRecord: existing, reused: true };
      if (resumable.length || candidates.some((entry) =>
        entry.paymentStatus === 'PAID' || entry.payment?.status === 'PAID' ||
        (entry.paymentStatus !== 'REFUNDED' && (entry.payment?.cashfreeOrderId || entry.payment?.previousOrders.length)))) {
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
          registrationCode: generateRegistrationCode(),
          competitionId: competition.id,
          categoryId: category.id,
          groupId: resolvedGroup ? resolvedGroup.id : null,
          groupName: resolvedGroup ? resolvedGroup.name : null,
          participantName: input.participantName,
          email: input.email,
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
          returnUrl: req.body?.returnUrl,
        });

    res.status(reused ? 200 : 201).json({
      reusedPendingRegistration: reused,
      alreadyPaid: publicPaymentStatus(paymentInit.registration) === 'PAID',
      registration: serializePublicRegistration(paymentInit.registration),
      cashfree: paymentInit.cashfree,
      statusToken: paymentInit.statusToken,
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
      retryAllowed: canRetryPublicOrder(result),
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
      canRetryPayment: env.isCashfreeConfigured && !isCollectionBlocked(updated) && canRetryPublicOrder(result),
      registration: serializePublicRegistration(updated),
      statusToken: checkout.statusToken,
    });
  } catch (err) {
    next(err);
  }
}
