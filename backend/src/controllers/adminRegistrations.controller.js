import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import {
  MANUAL_ORDER_RESERVED,
  buildCashfreeOrderId,
  cashfreeIdempotencyKey,
  createCashfreeOrder,
  createCashfreeUpiQr,
  createCheckoutStatusToken,
  fetchCashfreeOrderState,
  toPaisa,
  terminateCashfreeOrder,
} from '../services/cashfree.service.js';
import {
  generateRegistrationsCsv,
  generateRegistrationsExcel,
} from '../services/export.service.js';
import {
  isCollectionBlocked, isManualPayment, publicPaymentStatus, verifyCashfreePayment,
} from '../services/paymentSettlement.service.js';
import { categoryMatchesMeasurements, categoryMatchesGender } from '../services/categoryRules.js';
import { assertTrunkInCategoryRange } from '../services/trunkRange.service.js';
import { HttpError } from '../utils/httpError.js';
import { checkAgeEligibility } from '../utils/ageEligibility.js';
import {
  generateRegistrationCode,
  validatePublicRegistration,
  validateRegistrationStatusUpdate,
} from '../utils/registrationValidation.js';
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

const VALID_PAYMENT_STATUSES = new Set([
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
]);

const VALID_REGISTRATION_STATUSES = new Set([
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
]);

/**
 * Overall registration counts for a competition (independent of pagination,
 * search and status filters). Respects the All / Online / Manual source tab.
 */
async function buildRegistrationSummary(prisma, competitionId, source) {
  const base = { competitionId };
  if (source === 'ONLINE') base.isManual = false;
  else if (source === 'MANUAL') base.isManual = true;

  const [total, confirmed, paid, unpaid, cancelled] = await Promise.all([
    prisma.registration.count({ where: base }),
    prisma.registration.count({ where: { ...base, registrationStatus: 'CONFIRMED' } }),
    prisma.registration.count({ where: { ...base, paymentStatus: 'PAID' } }),
    prisma.registration.count({ where: { ...base, paymentStatus: { not: 'PAID' } } }),
    prisma.registration.count({ where: { ...base, registrationStatus: 'CANCELLED' } }),
  ]);

  return { total, confirmed, paid, unpaid, cancelled };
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
    const registrationStatus =
      typeof req.query.registrationStatus === 'string'
        ? req.query.registrationStatus.trim().toUpperCase()
        : '';
    const paymentStatus =
      typeof req.query.paymentStatus === 'string'
        ? req.query.paymentStatus.trim().toUpperCase()
        : '';
    const source =
      typeof req.query.source === 'string'
        ? req.query.source.trim().toUpperCase()
        : '';
    const sortOrder = req.query.sort === 'oldest' ? 'asc' : 'desc';

    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit || '15', 10) || 15)
    );

    const where = {};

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

    if (
      registrationStatus &&
      VALID_REGISTRATION_STATUSES.has(registrationStatus)
    ) {
      where.registrationStatus = registrationStatus;
    }

    if (paymentStatus && VALID_PAYMENT_STATUSES.has(paymentStatus)) {
      where.paymentStatus = paymentStatus;
    }

    if (source === 'ONLINE') {
      where.isManual = false;
    } else if (source === 'MANUAL') {
      where.isManual = true;
    }

    const [total, registrations, summary] = await Promise.all([
      prisma.registration.count({ where }),
      prisma.registration.findMany({
        where,
        include: REGISTRATION_INCLUDE,
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      competitionId ? buildRegistrationSummary(prisma, competitionId, source) : null,
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.status(200).json({
      registrations: registrations.map(serializeRegistration),
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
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

async function manualCheckout(prisma, registration, sessionId = null, checkoutOnly = false) {
  const orderId = registration.payment.cashfreeOrderId;
  let cfPaymentId = null;
  let qrDataUrl = null;
  if (!sessionId) {
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${registration.payment.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${registration.id} FOR UPDATE`;
      const current = await tx.registration.findUnique({
        where: { id: registration.id }, include: REGISTRATION_INCLUDE,
      });
      if (!current || current.payment?.cashfreeOrderId !== orderId || isCollectionBlocked(current)) {
        throw new HttpError(409, 'Check this registration’s existing payment before opening checkout.');
      }
      if (current.payment.verificationSource !== MANUAL_ORDER_RESERVED) return false;

      try {
        const competitionRoute = encodeURIComponent(current.competition.slug || current.competition.id);
        await createCashfreeOrder({
          orderId,
          idempotencyKey: cashfreeIdempotencyKey(orderId),
          amount: current.payment.amount,
          customerId: current.id,
          customerName: current.participantName,
          customerEmail: current.email,
          customerPhone: current.mobileNumber,
          returnUrl: `${env.publicAppUrl.replace(/\/+$/, '')}/competitions/${competitionRoute}?order_id={order_id}`,
        });
      } catch {
        // Keep the reserved order linked. Cashfree may have processed the request.
        return false;
      }
      await tx.payment.update({
        where: { id: current.payment.id }, data: { verificationSource: 'ADMIN_MANUAL_UPI_QR' },
      });
      return true;
    }, { timeout: 25_000, maxWait: 15_000 });

    const result = await verifyCashfreePayment(prisma, registration.payment.id, {
      source: 'CASHFREE_ADMIN_VERIFY', include: REGISTRATION_INCLUDE,
    });
    registration = result.registration;
    if (!result.canPay || result.currentOrder?.orderStatus !== 'ACTIVE' ||
        result.currentOrder.orderId !== orderId || !result.currentOrder.paymentSessionId) {
      throw new HttpError(409, 'Check this registration’s existing payment before opening checkout.');
    }
    sessionId = result.currentOrder.paymentSessionId;
    // Only the request that created this order starts a QR attempt. Resuming a
    // registration reuses its hosted checkout and verifies outstanding attempts.
    if (created && !checkoutOnly && !result.currentOrder.attempts.length) {
      const qr = await createCashfreeUpiQr({ paymentSessionId: sessionId });
      ({ cfPaymentId, qrDataUrl } = qr);
    }
  }
  return {
    registration: serializeRegistration(registration),
    statusToken: createCheckoutStatusToken(registration.id, orderId),
    upiQr: checkoutOnly ? null : { orderId, cfPaymentId, qrDataUrl, amount: Number(registration.payment.amount), paymentSessionId: sessionId },
    cashfree: { configured: true, mode: env.cashfreeEnv, paymentSessionId: sessionId, orderId },
  };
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
      'PENDING',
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
        'Invalid payment method. Expected Cash, UPI, Offline, Online, or Pending.'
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
    const isOffline = rawMethod === 'CASH' || rawMethod === 'OFFLINE';
    const requestedId = isOnline ? req.body.paymentRequestId : undefined;
    const resumeId = req.body.resumeRegistrationId;
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    if (requestedId !== undefined && (typeof requestedId !== 'string' || !uuid.test(requestedId))) {
      throw new HttpError(400, 'Invalid payment request ID.');
    }
    if (resumeId !== undefined && (typeof resumeId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(resumeId))) {
      throw new HttpError(400, 'Invalid registration ID.');
    }
    const match = {
      ...(resumeId ? { id: resumeId } : req.body.separateEntry === true && { id: requestedId }),
      competitionId: competition.id,
      categoryId: targetCategory.id,
      groupId: targetGroup?.id || null,
      participantName: { equals: validated.participantName, mode: 'insensitive' },
      mobileNumber: { endsWith: validated.mobileNumber.replace(/\D/g, '').slice(-10) },
      paymentStatus: { not: 'REFUNDED' },
      OR: [{ registrationStatus: { not: 'CANCELLED' } }, { paymentStatus: 'PAID' }, { payment: { status: 'PAID' } }],
    };
    const matches = !resumeId && req.body.separateEntry === true && !requestedId ? [] : await prisma.registration.findMany({
      where: match, include: { payment: { include: { previousOrders: true } } },
    });
    if (resumeId && !matches.length) {
      throw new HttpError(409, 'The payment entry has changed. Open the original registration to check it.');
    }
    if (matches.length > 1) {
      throw new HttpError(409, 'Several entries match. Review them in Registrations or select “Start a separate registration”.');
    }
    const existing = matches[0];

    if (existing && isCollectionBlocked(existing)) {
      throw new HttpError(
        409,
        `This entry is already paid. Select “Start a separate registration” to add another entry.`
      );
    }

    if (isOnline && !env.isCashfreeConfigured) {
      throw new HttpError(503, 'Cashfree is unavailable. No online checkout was opened.');
    }
    const manualConfirmation = isOffline ? offlineConfirmation(req, rawMethod,
      String(req.body.paymentReference || '').trim()) : undefined;

    if (existing?.payment?.cashfreeOrderId || existing?.payment?.previousOrders?.length) {
      const options = { source: 'CASHFREE_ADMIN_VERIFY', include: REGISTRATION_INCLUDE };
      let result = await verifyCashfreePayment(prisma, existing.payment.id, options);
      if (isOffline && result.canPay && result.currentOrder?.orderStatus === 'ACTIVE') {
        await terminateCashfreeOrder(result.currentOrder.orderId);
        result = await verifyCashfreePayment(prisma, existing.payment.id, options);
      }
      if (result.registration.paymentStatus === 'PAID') {
        throw new HttpError(409, 'This payment succeeded. Do not collect payment again.');
      }
      if (isOnline && result.canPay && result.currentOrder?.orderStatus === 'ACTIVE' &&
          result.currentOrder.paymentSessionId) {
        return res.status(200).json(await manualCheckout(prisma, result.registration,
          result.currentOrder.paymentSessionId, req.body.checkoutOnly === true));
      }
      if (isOnline && result.canRecoverReservedOrder && existing.payment.verificationSource === MANUAL_ORDER_RESERVED) {
        return res.status(200).json(await manualCheckout(prisma, result.registration, null, req.body.checkoutOnly === true));
      }
      if (!result.canPay || !result.allEnded) {
        throw new HttpError(409, 'Online payment is awaiting verification. Check it again before collecting payment.');
      }
    }

    const registrationCode = existing?.registrationCode || generateRegistrationCode();

    let isPaid = false;
    let regStatus = 'PENDING';
    let payStatus = 'PENDING';
    let verificationSource = 'ADMIN_MANUAL';
    let paymentMethodStored = rawMethod;

    if (isOffline) {
      // Offline payment marked Paid only after admin confirmation
      isPaid = true;
      regStatus = isPaid ? 'CONFIRMED' : 'PENDING';
      payStatus = isPaid ? 'PAID' : 'PENDING';

      const refText =
        typeof req.body.paymentReference === 'string' &&
        req.body.paymentReference.trim()
          ? req.body.paymentReference.trim()
          : '';
      verificationSource = refText
        ? (rawMethod === 'CASH' ? `ADMIN_MANUAL (${refText})` : `ADMIN_OFFLINE (${refText})`)
        : 'ADMIN_MANUAL';

      const offType =
        typeof req.body.offlinePaymentMethod === 'string' &&
        req.body.offlinePaymentMethod.trim()
          ? req.body.offlinePaymentMethod.trim()
          : (rawMethod === 'CASH' ? 'CASH' : 'Cash');
      paymentMethodStored = rawMethod === 'CASH' && !req.body.offlinePaymentMethod ? 'CASH' : offType;
    } else if (isOnline) {
      // Online payment via Cashfree must be verified before marking Confirmed / Paid
      isPaid = false;
      regStatus = 'PENDING';
      payStatus = 'PENDING';
      verificationSource = MANUAL_ORDER_RESERVED;
      paymentMethodStored = 'UPI';
    } else {
      isPaid = false;
      regStatus = 'PENDING';
      payStatus = 'PENDING';
      verificationSource = 'ADMIN_MANUAL_PENDING';
      paymentMethodStored = 'PENDING';
    }

    const cashfreeOrderId = isOnline
      ? buildCashfreeOrderId(registrationCode)
      : null;

    const registration = await prisma.$transaction(async (tx) => {
      if (existing) {
        if (existing.payment) {
          await tx.$queryRaw`SELECT id FROM payments WHERE id = ${existing.payment.id} FOR UPDATE`;
        }
        await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${existing.id} FOR UPDATE`;
        const latest = await tx.registration.findUnique({
          where: { id: existing.id }, include: { payment: { include: { previousOrders: true } } },
        });
        if (!latest || isCollectionBlocked(latest) ||
            latest.payment?.id !== existing.payment?.id ||
            latest.payment?.cashfreeOrderId !== existing.payment?.cashfreeOrderId) {
          throw new HttpError(409, 'Payment changed while this form was open. Refresh and verify it before collecting money.');
        }
        if (latest.payment) {
          const orderIds = new Set([latest.payment.cashfreeOrderId,
            ...latest.payment.previousOrders.map(({ orderId }) => orderId)].filter(Boolean));
          const states = await Promise.all([...orderIds].map(fetchCashfreeOrderState)).catch(() => []);
          if (states.length !== orderIds.size || states.some((state) => !state.ended || !state.canPay ||
              state.orderAmount === null || state.orderAmount !== toPaisa(latest.payment.amount))) {
            throw new HttpError(409, 'Online payment is awaiting verification. Check it again before collecting payment.');
          }
        }
      }
      const amount = existing?.payment?.amount ?? competition.registrationFee;
      await tx.$queryRaw`SELECT id FROM competitions WHERE id = ${competition.id} FOR UPDATE`;
      if (!existing && (req.body.separateEntry !== true || requestedId) &&
          (await tx.registration.findMany({ where: match, select: { id: true }, take: 1 })).length) {
        throw new HttpError(409, 'This entry already exists. Reopen it to check the existing payment.');
      }
      const requestedTrunk = req.body.trunkNumber === '' || req.body.trunkNumber == null ? null : Number(req.body.trunkNumber);
      if (requestedTrunk !== null && (!Number.isInteger(requestedTrunk) || requestedTrunk < 1 || requestedTrunk > 99999)) {
        throw new HttpError(400, 'Trunk number must be a positive whole number.');
      }
      const trunkNumberToAssign = requestedTrunk ?? existing?.trunkNumber ?? undefined;
      if (trunkNumberToAssign != null) assertTrunkInCategoryRange(targetCategory, trunkNumberToAssign);
      if (requestedTrunk !== null) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${competition.id}))`;
        const duplicate = await tx.registration.findFirst({ where: { competitionId: competition.id, trunkNumber: requestedTrunk, ...(existing ? { NOT: { id: existing.id } } : {}) }, select: { participantName: true } });
        if (duplicate) throw new HttpError(409, `Trunk number ${requestedTrunk} is already assigned to ${duplicate.participantName} in this competition.`);
      }

      if (existing) {
        if (existing.payment?.cashfreeOrderId) {
          await tx.paymentOrder.upsert({ where: { orderId: existing.payment.cashfreeOrderId },
            create: { orderId: existing.payment.cashfreeOrderId, paymentId: existing.payment.id }, update: {} });
        }
        return tx.registration.update({
          where: { id: existing.id },
          data: {
            categoryId: targetCategory.id,
            groupId: targetGroup?.id || null,
            groupName: targetGroup?.name || null,
            participantName: validated.participantName,
            email: validated.email ?? existing.email,
            mobileNumber: validated.mobileNumber,
            gender: validated.gender,
            age: validated.age,
            heightCm: validated.heightCm,
            weightKg: validated.weightKg,
            district: validated.district,
            representingType: validated.representingType,
            gymName: validated.gymName,
            registrationStatus: regStatus,
            paymentStatus: payStatus,
            ...(trunkNumberToAssign !== undefined
              ? { trunkNumber: trunkNumberToAssign }
              : {}),
            isManual: true,
            paymentMethod: paymentMethodStored,
            payment: {
              upsert: {
                create: { amount, currency: 'INR', status: payStatus,
                  cashfreeOrderId, paidAt: isPaid ? new Date() : null, verifiedAt: isPaid ? new Date() : null, verificationSource, manualConfirmation },
                update: { amount, status: payStatus, cashfreeOrderId, cashfreePaymentId: null,
                  paidAt: isPaid ? new Date() : null, verifiedAt: isPaid ? new Date() : null, verificationSource, manualConfirmation },
              },
            },
          },
          include: REGISTRATION_INCLUDE,
        });
      }

      return tx.registration.create({
        data: {
          ...(requestedId && { id: requestedId }),
          registrationCode,
          competitionId: competition.id,
          categoryId: targetCategory.id,
          groupId: targetGroup?.id || null,
          groupName: targetGroup?.name || null,
          participantName: validated.participantName,
          email: validated.email,
          mobileNumber: validated.mobileNumber,
          gender: validated.gender,
          age: validated.age,
          heightCm: validated.heightCm,
          weightKg: validated.weightKg,
          district: validated.district,
          representingType: validated.representingType,
          gymName: validated.gymName,
          registrationStatus: regStatus,
          paymentStatus: payStatus,
          ...(trunkNumberToAssign !== undefined
            ? { trunkNumber: trunkNumberToAssign }
            : {}),
          isManual: true,
          paymentMethod: paymentMethodStored,
          payment: {
            create: {
              amount: competition.registrationFee,
              currency: 'INR',
              status: payStatus,
              cashfreeOrderId,
              paidAt: isPaid ? new Date() : null,
              verifiedAt: isPaid ? new Date() : null,
              verificationSource,
              manualConfirmation,
            },
          },
        },
        include: REGISTRATION_INCLUDE,
      });
    }, { timeout: 25_000, maxWait: 15_000 });

    if (isOnline) return res.status(201).json(await manualCheckout(prisma, registration, null, req.body.checkoutOnly === true));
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
      throw new HttpError(404, 'Registration not found.');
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
    const registration = await prisma.$transaction(async (tx) => {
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
        data: { registrationStatus: 'CONFIRMED', paymentStatus: 'PAID', paymentMethod: 'ON_SITE' },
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
    const registrationStatus =
      typeof req.query.registrationStatus === 'string'
        ? req.query.registrationStatus.trim().toUpperCase()
        : '';
    const paymentStatus =
      typeof req.query.paymentStatus === 'string'
        ? req.query.paymentStatus.trim().toUpperCase()
        : '';

    const where = {};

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

    if (
      registrationStatus &&
      VALID_REGISTRATION_STATUSES.has(registrationStatus)
    ) {
      where.registrationStatus = registrationStatus;
    }

    if (paymentStatus && VALID_PAYMENT_STATUSES.has(paymentStatus)) {
      where.paymentStatus = paymentStatus;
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
