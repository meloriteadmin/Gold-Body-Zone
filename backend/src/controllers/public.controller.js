import crypto from 'node:crypto';
import { findPaymentByOrder } from '../services/paymentLookup.service.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { categoryMatchesMeasurements } from '../services/categoryRules.js';
import {
  createCashfreeOrder,
  createCheckoutStatusToken,
  fetchCashfreeOrderState,
  verifyCheckoutStatusToken,
} from '../services/cashfree.service.js';
import {
  sendContactEnquiryEmail,
  sendRegistrationAcknowledgementEmail,
} from '../services/email.service.js';
import { settleVerifiedPayment } from '../services/paymentSettlement.service.js';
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
  payment: true,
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

async function initiatePaymentAttemptForRegistration(
  prisma,
  registration,
  { returnUrl: customReturnUrl, requestOrigin } = {}
) {
  const competition = registration.competition;

  if (!env.isCashfreeConfigured) {
    return {
      cashfree: {
        configured: false,
        mode: env.cashfreeEnv,
        paymentSessionId: null,
        orderId: null,
        message:
          'Cashfree gateway credentials are not configured yet. Your registration has been saved with Payment Pending status.',
      },
      statusToken: createCheckoutStatusToken(
        registration.id,
        registration.id
      ),
      registration,
    };
  }

  const feeNumber = Number(registration.payment?.amount ?? competition?.registrationFee ?? NaN);
  if (!Number.isFinite(feeNumber) || feeNumber <= 0) {
    throw new HttpError(
      400,
      'Registration fee is not configured for online Cashfree payment.'
    );
  }

  if (registration.payment?.cashfreeOrderId) {
    const priorOrderId = registration.payment.cashfreeOrderId;
    const priorState = await fetchCashfreeOrderState(priorOrderId);
    if (priorState.nextStatus === 'PAID') {
      const settled = await settleVerifiedPayment({
        orderId: priorOrderId,
        nextStatus: 'PAID',
        cfPaymentId: priorState.cfPaymentId,
        paymentAmount: priorState.paymentAmount,
        paymentTime: priorState.paymentTime,
        verificationSource: 'CASHFREE_ORDER_VERIFY',
      });
      return {
        registration: settled,
        cashfree: { configured: true, mode: env.cashfreeEnv, orderId: priorOrderId, paymentSessionId: null },
        statusToken: createCheckoutStatusToken(registration.id, priorOrderId),
      };
    }

    if (priorState.hasPendingAttempt) {
      return {
        registration,
        cashfree: { configured: true, mode: env.cashfreeEnv, orderId: priorOrderId,
          paymentSessionId: null, message: 'Payment is still being verified. Do not pay again yet.' },
        statusToken: createCheckoutStatusToken(registration.id, priorOrderId),
      };
    }

    // An order can have several payment attempts. Keep its database mapping so
    // a delayed webhook cannot be orphaned by a replacement order.
    if (String(priorState.orderStatus).toUpperCase() === 'ACTIVE' && priorState.paymentSessionId) {
      return {
        registration,
        cashfree: {
          configured: true,
          mode: env.cashfreeEnv,
          orderId: priorOrderId,
          paymentSessionId: priorState.paymentSessionId,
          message: null,
        },
        statusToken: createCheckoutStatusToken(registration.id, priorOrderId),
      };
    }

    if (!['EXPIRED', 'TERMINATED'].includes(String(priorState.orderStatus).toUpperCase())) {
      throw new HttpError(409, 'Payment is still being verified. Please check again before paying.');
    }
    return renewExpiredOrder(prisma, registration, priorOrderId, { returnUrl: customReturnUrl, requestOrigin });
  }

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

    let cfOrder;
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
      if (!recovered?.paymentSessionId || recovered.orderAmount !== feeNumber) throw createError;
      cfOrder = {
        orderId: recovered.orderId,
        paymentSessionId: recovered.paymentSessionId,
      };
    }
    if (cfOrder.orderId !== orderId || !cfOrder.paymentSessionId) {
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
    return { cfOrder };
  }, { timeout: 45_000, maxWait: 20_000 });

  if (reservation.current?.paymentStatus === 'PAID') {
    return {
      registration: reservation.current,
      cashfree: { configured: true, mode: env.cashfreeEnv, paymentSessionId: null,
        orderId: reservation.current.payment?.cashfreeOrderId || null },
      statusToken: createCheckoutStatusToken(registration.id, reservation.current.payment?.cashfreeOrderId || registration.id),
    };
  }
  if (reservation.current) {
    return initiatePaymentAttemptForRegistration(prisma, reservation.current, {
      returnUrl: customReturnUrl, requestOrigin,
    });
  }
  const { cfOrder } = reservation;

  const refreshed = await prisma.registration.findUnique({
    where: { id: registration.id },
    include: PUBLIC_REG_INCLUDE,
  });

  return {
    cashfree: {
      configured: true,
      mode: env.cashfreeEnv,
      paymentSessionId: cfOrder.paymentSessionId,
      orderId: cfOrder.orderId,
      message: null,
    },
    statusToken: createCheckoutStatusToken(registration.id, cfOrder.orderId),
    registration: refreshed || registration,
  };
}

async function renewExpiredOrder(prisma, registration, previousOrderId, options) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${registration.payment.id} FOR UPDATE`;
    const current = await tx.registration.findUnique({ where: { id: registration.id }, include: PUBLIC_REG_INCLUDE });
    if (current.payment.cashfreeOrderId !== previousOrderId || current.paymentStatus === 'PAID') return { current };
    const state = await fetchCashfreeOrderState(previousOrderId);
    if (state.nextStatus === 'PAID' || state.hasPendingAttempt ||
        !['EXPIRED', 'TERMINATED'].includes(state.orderStatus)) return { current };
    await tx.paymentOrder.upsert({ where: { orderId: previousOrderId },
      create: { orderId: previousOrderId, paymentId: current.payment.id }, update: {} });
    await tx.payment.update({ where: { id: current.payment.id }, data: { cashfreeOrderId: null } });
    current.payment.cashfreeOrderId = null;
    const hex = crypto.createHash('sha256').update(previousOrderId).digest('hex');
    current.nextIdempotencyKey = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
    current.nextOrderId = `CF-${current.nextIdempotencyKey}`;
    // Reuse the existing transaction; do not commit a cleared order reference.
    const adapter = { ...tx, $transaction: (fn) => fn(tx) };
    return { response: await initiatePaymentAttemptForRegistration(adapter, current, options) };
  }, { timeout: 60_000, maxWait: 20_000 });
  return result.response || initiatePaymentAttemptForRegistration(prisma, result.current, options);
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

    // Match phone as well as optional email so omitting/changing email cannot duplicate an entry.
    const phone = input.mobileNumber.replace(/\D/g, '').slice(-10);
    const matches = await prisma.registration.findMany({
      where: { competitionId: competition.id, OR: [
        ...(input.email ? [{ email: input.email }] : []),
        { mobileNumber: { endsWith: phone } },
      ] }, include: PUBLIC_REG_INCLUDE,
    });
    const existing = matches[0] || null;
    if (matches.length > 1) throw new HttpError(409, 'Multiple existing entries match these details. Please contact the organizer before paying.');
    if (existing) {
      if (existing.registrationStatus === 'CANCELLED' || existing.paymentStatus === 'REFUNDED') {
        throw new HttpError(409, 'This registration was cancelled or refunded. Please contact the organizer.');
      }
      const token = req.body?.statusToken;
      const ownsCheckout = verifyCheckoutStatusToken(token, existing.id, existing.id) ||
        (existing.payment?.cashfreeOrderId && verifyCheckoutStatusToken(token, existing.id, existing.payment.cashfreeOrderId));
      // Recovery requires the original form details, never an email/phone lookup alone.
      const sameText = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const matchesOriginal = sameText(existing.participantName, input.participantName) &&
        String(existing.mobileNumber || '').replace(/\D/g, '').slice(-10) === phone &&
        sameText(existing.district, input.district) && existing.age === input.age &&
        existing.gender === input.gender && sameText(existing.gymName, input.gymName);
      if (!ownsCheckout && !matchesOriginal) {
        throw new HttpError(409, 'An entry already exists. To resume it, enter the same name, mobile, age, district and gym, or contact the organizer.');
      }
      // Never overwrite an existing entry: a successful payment can arrive at any moment.
      const paymentInit = existing.paymentStatus === 'PAID'
        ? { registration: existing, cashfree: { configured: env.isCashfreeConfigured, paymentSessionId: null,
            orderId: existing.payment?.cashfreeOrderId },
            statusToken: createCheckoutStatusToken(existing.id, existing.payment?.cashfreeOrderId || existing.id) }
        : await initiatePaymentAttemptForRegistration(prisma, existing, { returnUrl: req.body?.returnUrl });
      return res.status(200).json({ reusedPendingRegistration: true,
        alreadyPaid: paymentInit.registration.paymentStatus === 'PAID',
        registration: serializePublicRegistration(paymentInit.registration),
        cashfree: paymentInit.cashfree, statusToken: paymentInit.statusToken });
    }

    const registrationRecord = await prisma.$transaction(async (tx) => {
      // Serialize registration creation for this event, including requests without email.
      await tx.$queryRaw`SELECT id FROM competitions WHERE id = ${competition.id} FOR UPDATE`;
      const duplicate = await tx.registration.findFirst({ where: {
        competitionId: competition.id, OR: [
          ...(input.email ? [{ email: input.email }] : []), { mobileNumber: { endsWith: phone } },
        ],
      } });
      if (duplicate) throw new HttpError(409, 'Your registration was just saved. Submit the same details again to resume payment.');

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

      return tx.registration.create({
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
    });

    const paymentInit = await initiatePaymentAttemptForRegistration(
      prisma,
      registrationRecord,
      {
        returnUrl: req.body?.returnUrl,
        requestOrigin: req.headers?.origin,
      }
    );

    if (registrationRecord.email) sendRegistrationAcknowledgementEmail(registrationRecord.id).catch(
      (emailErr) => {
        console.error(
          `[email] Async acknowledgement email failed for registration ${registrationRecord.id}:`,
          emailErr?.message || emailErr
        );
      }
    );

    res.status(existing ? 200 : 201).json({
      reusedPendingRegistration: Boolean(existing),
      registration: serializePublicRegistration(paymentInit.registration),
      cashfree: paymentInit.cashfree,
      statusToken: paymentInit.statusToken,
      acknowledgementEmail: { queued: Boolean(registrationRecord.email) },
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

    if (registration.paymentStatus === 'REFUNDED') {
      throw new HttpError(409, 'This registration was refunded. Contact the organizer for a new payment.');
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
    const tokenAuthorized =
      verifyCheckoutStatusToken(bodyToken, registration.id, registration.id) ||
      (registration.payment?.cashfreeOrderId &&
        verifyCheckoutStatusToken(
          bodyToken,
          registration.id,
          registration.payment.cashfreeOrderId
        ));

    if (!tokenAuthorized) {
      throw new HttpError(
        403,
        'Invalid checkout session to retry payment.'
      );
    }

    if (
      registration.paymentStatus === 'PAID' &&
      registration.registrationStatus === 'CONFIRMED'
    ) {
      return res.status(200).json({
        alreadyPaid: true,
        registration: serializePublicRegistration(registration),
        cashfree: {
          configured: env.isCashfreeConfigured,
          mode: env.cashfreeEnv,
          paymentSessionId: null,
          orderId: registration.payment?.cashfreeOrderId || null,
          message: 'Payment is already verified and registration is confirmed.',
        },
        statusToken: createCheckoutStatusToken(
          registration.id,
          registration.payment?.cashfreeOrderId || registration.id
        ),
      });
    }

    assertDeadlineOpen(registration.competition.registrationDeadline);

    // Check existing order on Cashfree first in case a delayed payment actually completed.
    if (registration.payment?.cashfreeOrderId && env.isCashfreeConfigured) {
      const orderState = await fetchCashfreeOrderState(
        registration.payment.cashfreeOrderId
      );
      if (orderState.nextStatus === 'PAID') {
        const settled = await settleVerifiedPayment({
          orderId: registration.payment.cashfreeOrderId,
          nextStatus: 'PAID',
          cfPaymentId: orderState.cfPaymentId,
          paymentAmount: orderState.paymentAmount,
          paymentTime: orderState.paymentTime,
          verificationSource: 'CASHFREE_ORDER_VERIFY',
        });
        return res.status(200).json({
          alreadyPaid: true,
          registration: serializePublicRegistration(settled),
          cashfree: {
            configured: true,
            mode: env.cashfreeEnv,
            paymentSessionId: null,
            orderId: registration.payment.cashfreeOrderId,
            message: 'Payment was verified and your registration is confirmed.',
          },
          statusToken: createCheckoutStatusToken(
            settled.id,
            registration.payment.cashfreeOrderId
          ),
        });
      }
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
      alreadyPaid: false,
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

    const cfState = await fetchCashfreeOrderState(orderId);

    const updatedRegistration = await settleVerifiedPayment({
      orderId,
      nextStatus: cfState.nextStatus,
      cfPaymentId: cfState.cfPaymentId,
      paymentAmount: cfState.paymentAmount,
      paymentTime: cfState.paymentTime,
      verificationSource: 'CASHFREE_ORDER_VERIFY',
    });

    res.status(200).json({
      verified: updatedRegistration.paymentStatus === 'PAID',
      orderStatus: cfState.orderStatus,
      registration: serializePublicRegistration(updatedRegistration),
      statusToken: createCheckoutStatusToken(updatedRegistration.id, orderId),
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

    const isPaid =
      registration.paymentStatus === 'PAID' &&
      registration.registrationStatus === 'CONFIRMED';

    const canRetryPayment = !isPaid && registration.registrationStatus !== 'CANCELLED';

    const tokenAuthorized =
      verifyCheckoutStatusToken(statusToken, registration.id, registration.id) ||
      (registration.payment?.cashfreeOrderId &&
        verifyCheckoutStatusToken(
          statusToken,
          registration.id,
          registration.payment.cashfreeOrderId
        ));

    if (!tokenAuthorized) {
      return res.status(200).json({ registered: false, registration: null });
    }

    return res.status(200).json({
      registered: true,
      isPaid,
      canRetryPayment,
      registration: serializePublicRegistration(registration),
      statusToken: createCheckoutStatusToken(
        registration.id,
        registration.payment?.cashfreeOrderId || registration.id
      ),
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
