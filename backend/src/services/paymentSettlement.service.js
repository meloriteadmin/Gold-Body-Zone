import {
  fetchCashfreeOrderState, isCashfreeRateLimited, MANUAL_ORDER_RESERVED, PUBLIC_ORDER_RESERVED, toPaisa,
} from './cashfree.service.js';
import { HttpError } from '../utils/httpError.js';

function orderIds(payment) {
  return [...new Set([payment.cashfreeOrderId, ...payment.previousOrders.map(({ orderId }) => orderId)].filter(Boolean))];
}

export function isManualPayment(payment) {
  return Boolean(payment?.manualConfirmation ||
    /^ADMIN_(ONSITE:|OFFLINE(?:$| \()|MANUAL(?:$| \())/.test(payment?.verificationSource || ''));
}

export function paymentConfirmationType(payment) {
  if (payment?.cashfreeConfirmedAt && payment.cashfreeOrderId && payment.cashfreePaymentId) return 'CASHFREE';
  return isManualPayment(payment) ? 'MANUAL' : null;
}

export const VERIFIED_PAYMENT_WHERE = {
  OR: [
    { cashfreeConfirmedAt: { not: null }, cashfreeOrderId: { not: null }, cashfreePaymentId: { not: null } },
    { cashfreeOrderId: null, manualConfirmation: { path: ['confirmedAt'], string_contains: 'T' } },
    { cashfreeOrderId: null, verificationSource: { in: ['ADMIN_OFFLINE', 'ADMIN_MANUAL'] } },
    { cashfreeOrderId: null, verificationSource: { startsWith: 'ADMIN_OFFLINE (' } },
    { cashfreeOrderId: null, verificationSource: { startsWith: 'ADMIN_MANUAL (' } },
    { cashfreeOrderId: null, verificationSource: { startsWith: 'ADMIN_ONSITE:' } },
  ],
};

export const CONFIRMED_PAID_WHERE = {
  registrationStatus: 'CONFIRMED',
  paymentStatus: 'PAID',
  payment: { is: { status: 'PAID', ...VERIFIED_PAYMENT_WHERE } },
};

export function publicPaymentStatus(registration) {
  if (registration.paymentStatus !== 'PAID') return registration.paymentStatus;
  const payment = registration.payment;
  const confirmation = paymentConfirmationType(payment);
  return confirmation === 'CASHFREE' ||
    (confirmation === 'MANUAL' && !payment.cashfreeOrderId) ? 'PAID' : 'PENDING';
}

export function isCollectionBlocked(registration, payment = registration.payment) {
  return registration.registrationStatus === 'CANCELLED' ||
    [registration.paymentStatus, payment?.status]
      .some((status) => status === 'PAID' || status === 'REFUNDED');
}

/**
 * Check all linked orders before applying a registration-wide result. Each check
 * records the current gateway result independently of the stored payment status.
 */
export async function verifyCashfreePayment(prisma, paymentId, {
  source, include,
} = {}) {
  const checkedAt = new Date();
  const snapshot = await prisma.payment.findUnique({
    where: { id: paymentId }, include: { previousOrders: true, registration: true },
  });
  if (!snapshot) throw new HttpError(404, 'Matching payment not found.');
  const ids = orderIds(snapshot);
  if (!ids.length) {
    return {
      registration: await prisma.registration.findUnique({ where: { id: snapshot.registrationId }, include }),
      verification: null, canPay: !isCollectionBlocked(snapshot.registration, snapshot), currentOrder: null, allEnded: true,
    };
  }

  const states = [];
  for (const orderId of ids) {
    try {
      states.push(await fetchCashfreeOrderState(orderId));
    } catch (error) {
      states.push({
        orderId, nextStatus: 'UNAVAILABLE', transactions: [], canPay: false, ended: false, missing: error.cashfreeOrderMissing === true,
        issues: [error.statusCode === 429 ? 'RATE_LIMITED' : 'ORDER_UNAVAILABLE'],
      });
      if (isCashfreeRateLimited()) break;
    }
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${snapshot.registrationId} FOR UPDATE`;
    const payment = await tx.payment.findUnique({
      where: { id: paymentId }, include: { previousOrders: true, registration: true },
    });
    if (!payment) throw new HttpError(404, 'Matching payment not found.');

    const currentIds = orderIds(payment);
    const currentStates = states.filter((state) => currentIds.includes(state.orderId));
    const issues = new Set(states.flatMap((state) => state.issues));
    const incomplete = states.length !== currentIds.length ||
      currentIds.some((id) => !states.find((state) => state.orderId === id));
    if (incomplete) issues.add('INCOMPLETE_ORDER_CHECK');

    const known = new Map((payment.cashfreeVerification?.transactions || [])
      .map((transaction) => [transaction.id, transaction]));
    const observed = new Map();
    const conflictingIds = new Set();
    const successful = new Set(currentStates.flatMap((state) =>
      (state.attempts || []).filter(({ status }) => status === 'SUCCESS').map(({ id }) => id)));
    for (const state of currentStates) {
      if (state.nextStatus === 'UNAVAILABLE') continue;
      if (state.orderAmount === null || state.orderAmount !== toPaisa(payment.amount)) {
        issues.add('ORDER_AMOUNT_MISMATCH');
        continue;
      }
      for (const transaction of state.transactions) {
        if (transaction.amount !== toPaisa(payment.amount) || transaction.currency !== payment.currency) {
          issues.add('TRANSACTION_AMOUNT_OR_CURRENCY_MISMATCH');
          continue;
        }
        const prior = known.get(transaction.id);
        if (prior && prior.orderId !== transaction.orderId) {
          issues.add('TRANSACTION_ORDER_MISMATCH');
          conflictingIds.add(transaction.id);
          continue;
        }
        observed.set(transaction.id, transaction);
        if (!prior) known.set(transaction.id, transaction);
      }
    }
    for (const id of conflictingIds) observed.delete(id);
    if (known.size > 1 || successful.size > 1 ||
        payment.cashfreeVerification?.issues?.includes('MULTIPLE_SUCCESSFUL_TRANSACTIONS')) {
      issues.add('MULTIPLE_SUCCESSFUL_TRANSACTIONS');
    }

    const currentOrder = states.find((state) => state.orderId === payment.cashfreeOrderId) || null;
    const historicalOrders = states.filter((state) => state.orderId !== payment.cashfreeOrderId);
    const allEnded = !incomplete && states.every((state) => state.ended);
    const available = !incomplete && states.every((state) => state.nextStatus !== 'UNAVAILABLE');
    const definitiveUnpaid = available && states.every((state) => state.canPay);
    const canPay = definitiveUnpaid && !known.size && !issues.size &&
      historicalOrders.every((state) => state.ended);
    const hasOnlyFailedAttempts = definitiveUnpaid && !issues.size && (currentOrder?.nextStatus === 'FAILED' ||
      (allEnded && states.some((state) => state.nextStatus === 'FAILED')));
    const nextStatus = observed.size ? 'PAID'
      : !available ? 'UNAVAILABLE'
      : hasOnlyFailedAttempts ? 'FAILED' : 'PENDING';

    const manual = isManualPayment(payment);
    const refunded = [payment.status, payment.registration.paymentStatus].includes('REFUNDED');
    const storedPaid = [payment.status, payment.registration.paymentStatus].includes('PAID');
    const matchesStored = observed.get(payment.cashfreePaymentId);
    let verified = null;
    if (!refunded && !manual && !payment.cashfreeConfirmedAt) {
      if (storedPaid && payment.cashfreePaymentId) {
        verified = matchesStored || null;
        if (!verified && observed.size) issues.add('STORED_TRANSACTION_MISMATCH');
      } else if (!storedPaid || (available && !issues.size && successful.size === 1 && known.size === 1 && observed.size === 1)) {
        verified = observed.values().next().value || null;
      }
    }
    if (verified) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'cashfree:' + verified.id}))`;
      const owner = await tx.payment.findUnique({ where: { cashfreePaymentId: verified.id }, select: { id: true } });
      if (owner && owner.id !== payment.id) {
        issues.add('TRANSACTION_ALREADY_LINKED');
        verified = null;
      }
    }

    const matchesStoredTransaction = Boolean(verified || (matchesStored && matchesStored.orderId === payment.cashfreeOrderId));
    if (storedPaid && !manual && !matchesStoredTransaction) {
      issues.add('STORED_PAID_NOT_CONFIRMED_BY_CASHFREE');
    }
    if (manual && observed.size) issues.add('ONLINE_SUCCESS_AFTER_MANUAL_CONFIRMATION');

    const stale = payment.cashfreeCheckedAt && payment.cashfreeCheckedAt > checkedAt;
    const verification = stale
      ? { ...payment.cashfreeVerification,
        issues: [...new Set([...(payment.cashfreeVerification?.issues || []), ...issues])],
        transactions: [...known.values()] }
      : {
        status: nextStatus, source, issues: [...issues], transactions: [...known.values()],
        orders: states.map((state) => ({
          orderId: state.orderId, orderStatus: state.orderStatus || null, status: state.nextStatus, attempts: state.attempts || [],
        })),
      };

    // Do not displace the captured order of a prior verified payment or a refund.
    if (verified && payment.cashfreeOrderId && verified.orderId !== payment.cashfreeOrderId) {
      await tx.paymentOrder.upsert({
        where: { orderId: payment.cashfreeOrderId },
        create: { orderId: payment.cashfreeOrderId, paymentId },
        update: {},
      });
    }

    const status = refunded ? 'REFUNDED' : verified || storedPaid ? 'PAID'
      : stale ? payment.status
      : nextStatus === 'FAILED' ? 'FAILED' : 'PENDING';
    const confirmedAt = verified ? new Date() : null;
    // Once Cashfree returns the order, a future 404 must not recreate it.
    const reservationSource = currentOrder?.orderStatus && {
      [PUBLIC_ORDER_RESERVED]: 'CASHFREE_ORDER_CREATE',
      [MANUAL_ORDER_RESERVED]: 'ADMIN_MANUAL_UPI_QR',
    }[payment.verificationSource];
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status,
        cashfreeVerification: verification,
        ...(!stale && { cashfreeCheckedAt: checkedAt }),
        ...(reservationSource && !storedPaid && !refunded && { verificationSource: reservationSource }),
        ...(verified && {
          cashfreeOrderId: verified.orderId, cashfreePaymentId: verified.id,
          paidAt: verified.paidAt ? new Date(verified.paidAt) : payment.paidAt,
          cashfreeConfirmedAt: confirmedAt, verifiedAt: confirmedAt, verificationSource: source,
        }),
      },
    });

    const shouldConfirm = Boolean(verified && payment.registration.registrationStatus !== 'CANCELLED');
    const where = { id: payment.registrationId };
    const registration = payment.registration.paymentStatus !== status ||
      (shouldConfirm && payment.registration.registrationStatus !== 'CONFIRMED')
      ? await tx.registration.update({ where, include, data: {
        paymentStatus: status,
        ...(shouldConfirm && { registrationStatus: 'CONFIRMED' }),
      } })
      : await tx.registration.findUnique({ where, include });
    const blocked = isCollectionBlocked(payment.registration, payment) || Boolean(verified);
    return {
      registration, verification, available, currentOrder, allEnded, matchesStoredTransaction,
      canRecoverReservedOrder: !blocked && !stale && currentOrder?.missing &&
        issues.size === 1 && issues.has('ORDER_UNAVAILABLE') && !known.size &&
        !incomplete && historicalOrders.every((state) => state.ended && state.canPay),
      canPay: canPay && !stale && !blocked,
    };
  });
}
