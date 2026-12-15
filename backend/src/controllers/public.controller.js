import { findPaymentByOrder } from '../services/paymentLookup.service.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { categoryMatchesMeasurements } from '../services/categoryRules.js';
import { createCheckoutStatusToken, verifyCheckoutStatusToken } from '../services/cashfree.service.js';
import { isCollectionBlocked, publicPaymentStatus, verifyCashfreePayment } from '../services/paymentSettlement.service.js';
import {
  CHECKOUT_FAILED, checkoutAuthorized, checkoutDetails, checkoutResponse, findCheckoutSession,
  inspectCheckoutSession, resumeCheckoutSession, startCheckoutSession,
} from '../services/checkoutSession.service.js';
import { HttpError } from '../utils/httpError.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import {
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

function sendCheckout(res, result, status = 200, orderId) {
  const response = checkoutResponse(result, orderId);
  return res.status(status).json({
    ...response, ended: result.ended === true,
    alreadyPaid: Boolean(result.registration && publicPaymentStatus(result.registration) === 'PAID'),
    registration: serializePublicRegistration(response.registration),
  });
}

function canRetryPublicOrder(result) {
  return result.canPay && result.currentOrder?.orderStatus === 'ACTIVE' &&
    Boolean(result.currentOrder.paymentSessionId);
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

    const result = await startCheckoutSession(prisma, {
      details: checkoutDetails(input, competition, category, resolvedGroup),
      token: req.body?.statusToken,
      resumeId: typeof req.body?.checkoutId === 'string' ? req.body.checkoutId : undefined,
      returnUrl: cashfreeReturnUrl(competition, req.body?.returnUrl),
    });
    return sendCheckout(res, result, result.registration ? 200 : 201);
  } catch (err) {
    next(err);
  }
}

export async function retryRegistrationPayment(req, res, next) {
  try {
    const prisma = getPrismaClient();
    const session = await prisma.checkoutSession.findUnique({
      where: { id: req.params.id }, include: { competition: true },
    });
    if (!session) {
      const registration = await prisma.registration.findUnique({ where: { id: req.params.id }, include: PUBLIC_REG_INCLUDE });
      const orderId = registration?.payment?.cashfreeOrderId;
      if (orderId && verifyCheckoutStatusToken(req.body?.statusToken, registration.id, orderId)) {
        return res.status(200).json({
          alreadyPaid: publicPaymentStatus(registration) === 'PAID',
          registration: serializePublicRegistration(registration), cashfree: { orderId },
          statusToken: createCheckoutStatusToken(registration.id, orderId),
        });
      }
      const retiredOrderId = 'CF-' + req.params.id;
      if (/^CF-[a-f0-9-]{36}$/i.test(retiredOrderId) &&
          verifyCheckoutStatusToken(req.body?.statusToken, req.params.id, retiredOrderId)) {
        return res.status(200).json({ ended: true, cashfree: { message: CHECKOUT_FAILED } });
      }
      throw new HttpError(404, 'Checkout session not found.');
    }
    if (!checkoutAuthorized(session, req.body?.statusToken)) {
      throw new HttpError(403, 'Invalid checkout session to retry payment.');
    }
    const result = await resumeCheckoutSession(prisma, session);
    return sendCheckout(res, result);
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

    const effectiveToken = statusToken || req.body?.status_token;
    if (!paymentRecord) {
      const session = await findCheckoutSession(prisma, orderId);
      if (session) {
        if (!checkoutAuthorized(session, effectiveToken, orderId)) {
          throw new HttpError(403, 'Unable to verify this payment without an authorized session.');
        }
        return sendCheckout(res, await inspectCheckoutSession(prisma, session), 200, orderId);
      }

      // The session can be promoted between the two reads. Look up the permanent
      // payment again before treating a signed, retired checkout as failed.
      const settled = await findPaymentByOrder(prisma, orderId, {
        include: { registration: { include: PUBLIC_REG_INCLUDE } },
      });
      if (settled) return await verifyStoredOrder(res, prisma, settled, orderId, effectiveToken);
      const checkoutId = orderId.match(/^CF-([a-f0-9-]{36})$/i)?.[1];
      if (checkoutId && verifyCheckoutStatusToken(effectiveToken, checkoutId, orderId)) {
        return res.status(200).json({ orderId, ended: true, retryAllowed: false, message: CHECKOUT_FAILED });
      }
      throw new HttpError(404, 'Matching payment order not found.');
    }
    return await verifyStoredOrder(res, prisma, paymentRecord, orderId, effectiveToken);
  } catch (err) {
    next(err);
  }
}

async function verifyStoredOrder(res, prisma, paymentRecord, orderId, effectiveToken) {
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

    const registrations = await prisma.registration.findMany({
      where: {
        competitionId: competition.id,
        email,
        registrationStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
      },
      include: PUBLIC_REG_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });

    const checkedRegistration = registrations.find((candidate) => {
      const ids = [candidate.id, candidate.payment?.cashfreeOrderId,
        ...(candidate.payment?.previousOrders || []).map(({ orderId }) => orderId)].filter(Boolean);
      return ids.some((id) => verifyCheckoutStatusToken(statusToken, candidate.id, id));
    });
    if (!checkedRegistration) {
      return res.status(200).json({ registered: false, registration: null });
    }
    const registration = checkedRegistration;
    const hasOrder = Boolean(registration.payment?.cashfreeOrderId || registration.payment?.previousOrders?.length);
    const result = hasOrder && env.isCashfreeConfigured
      ? await verifyCashfreePayment(prisma, registration.payment.id, {
        source: 'CASHFREE_ORDER_VERIFY', include: PUBLIC_REG_INCLUDE,
      })
      : { registration };
    const updated = result.registration;
    const orderId = updated.payment?.cashfreeOrderId || updated.id;
    const isPaid = publicPaymentStatus(updated) === 'PAID' && updated.registrationStatus === 'CONFIRMED';

    return res.status(200).json({
      registered: isPaid,
      isPaid,
      canRetryPayment: env.isCashfreeConfigured && !isCollectionBlocked(updated) && canRetryPublicOrder(result),
      registration: serializePublicRegistration(updated),
      statusToken: createCheckoutStatusToken(updated.id, orderId),
    });
  } catch (err) {
    next(err);
  }
}
