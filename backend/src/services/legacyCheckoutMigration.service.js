import { fetchCashfreeOrderState, toPaisa } from './cashfree.service.js';
import {
  checkoutClaim, checkoutDetails, checkoutInclude, inspectCheckoutSession, isFinanciallyProtected,
  lockCheckoutCompetition,
} from './checkoutSession.service.js';
import { paymentConfirmationType, verifyCashfreePayment } from './paymentSettlement.service.js';

const include = {
  competition: true, category: true, group: true,
  payment: { include: { previousOrders: true, refunds: { select: { id: true } } } },
  _count: { select: { judgeSelections: true, judgeRankings: true } },
};

function ordersFor(row) {
  const payment = row.payment;
  return [...new Set([payment?.cashfreeOrderId,
    ...(payment?.previousOrders || []).map((order) => order.orderId)].filter(Boolean))];
}

async function hasCompetitionReferences(tx, row) {
  if (row.trunkNumber != null || row.verifiedAt || row._count.judgeRankings || row._count.judgeSelections) return true;
  // Some judging state references participants in JSON rather than foreign keys.
  const matches = await tx.$queryRaw`
    SELECT 1 FROM live_heats WHERE competition_id = ${row.competitionId}
      AND position(${row.id} in to_jsonb(live_heats)::text) > 0
    UNION ALL
    SELECT 1 FROM live_competition_states WHERE competition_id = ${row.competitionId}
      AND position(${row.id} in to_jsonb(live_competition_states)::text) > 0
    UNION ALL
    SELECT 1 FROM live_heat_submissions submission JOIN live_heats heat ON heat.id = submission.heat_id
      WHERE heat.competition_id = ${row.competitionId}
      AND position(${row.id} in submission.payload::text) > 0
    LIMIT 1`;
  return matches.length > 0;
}

async function inspectLegacyOrders(row) {
  const ids = ordersFor(row);
  if (!ids.length) {
    // Only the old uncollected manual draft had a payment row without a
    // gateway order. Other unlinked payment records need investigation.
    const manualDraft = row.payment?.verificationSource === 'ADMIN_MANUAL_PENDING' &&
      row.payment.status === 'PENDING' && !row.payment.cashfreePaymentId && !row.payment.cashfreeVerification;
    return !row.payment || manualDraft ? 'REMOVE' : 'PRESERVED';
  }
  const amount = toPaisa(row.payment?.amount);
  if (amount === null || row.payment.currency !== 'INR') return 'PRESERVED';
  let allEnded = true;
  let captured = false;
  for (const id of ids) {
    try {
      const state = await fetchCashfreeOrderState(id);
      captured ||= state.transactions.some((payment) => payment.amount === amount &&
        payment.currency === row.payment.currency && state.orderAmount === amount);
      allEnded &&= state.ended && state.canPay && state.orderAmount === amount && row.payment.currency === 'INR';
    } catch {
      allEnded = false;
    }
  }
  if (captured) return 'RECOVER';
  return allEnded ? 'REMOVE' : 'MOVE';
}

export async function migrateLegacyCheckout(prisma, id, { apply = false } = {}) {
  const original = await prisma.registration.findUnique({ where: { id }, include });
  if (!original) return 'ALREADY_HANDLED';

  if (['PAID', 'REFUNDED'].includes(original.paymentStatus) && paymentConfirmationType(original.payment)) {
    return 'PRESERVED';
  }

  // For previously recorded online payments, preserve financial evidence even
  // if it cannot be reconciled today. Only the provider can verify a success.
  if (ordersFor(original).length && (apply || !isFinanciallyProtected(original))) {
    const inspected = await inspectLegacyOrders(original);
    if (inspected === 'RECOVER') {
      if (!apply) return 'RECOVER';
      const result = await verifyCashfreePayment(prisma, original.payment.id, { source: 'CASHFREE_LEGACY_MIGRATION' });
      return result.matchesStoredTransaction ? 'RECOVERED' : 'PRESERVED';
    }
  }

  const migrate = async (tx) => {
    if (apply) {
      await lockCheckoutCompetition(tx, original.competitionId);
      if (original.payment) await tx.$queryRaw`SELECT id FROM payments WHERE id = ${original.payment.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${id} FOR UPDATE`;
    }
    const row = apply ? await tx.registration.findUnique({ where: { id }, include }) : original;
    if (!row) return { action: 'ALREADY_HANDLED' };
    if (isFinanciallyProtected(row) || row.registrationStatus === 'CONFIRMED' ||
        await hasCompetitionReferences(tx, row)) return { action: 'PRESERVED' };
    const action = await inspectLegacyOrders(row);
    if (action === 'RECOVER' || !apply || action === 'PRESERVED') return { action };

    if (action === 'REMOVE') {
      await tx.registration.delete({ where: { id } });
      return { action: 'REMOVED' };
    }
    const details = checkoutDetails({
      ...row, heightCm: row.heightCm?.toString(), weightKg: row.weightKg?.toString(),
    }, row.competition, row.category, row.group, {
      groupName: row.groupName, aadhaarEncrypted: row.aadhaarEncrypted, aadhaarHash: row.aadhaarHash,
      aadhaarLast4: row.aadhaarLast4, aadhaarConsentAt: row.aadhaarConsentAt?.toISOString() ?? null,
      isManual: row.isManual, paymentMethod: row.paymentMethod, legacyCode: row.registrationCode,
      legacyCreatedAt: row.createdAt.toISOString(), legacyPaymentId: row.payment.id,
    });
    const claim = checkoutClaim(details);
    const [orderId, ...priorOrderIds] = ordersFor(row);
    // Multiple legacy entries for the same participant/division require review.
    // Preserve every candidate instead of choosing which payment belongs to them.
    const conflict = await tx.checkoutSession.findFirst({ where: {
      OR: [{ claim }, { orderId: { in: [orderId, ...priorOrderIds] } },
        { priorOrderIds: { hasSome: [orderId, ...priorOrderIds] } }],
    } });
    if (conflict) return { action: 'PRESERVED' };
    const session = await tx.checkoutSession.create({
      data: {
        id, claim, orderId, priorOrderIds, amount: row.payment.amount, details,
        competitionId: row.competitionId, categoryId: row.categoryId, groupId: row.groupId,
        createdAt: row.createdAt, reserved: false,
      },
      include: checkoutInclude,
    });
    await tx.registration.delete({ where: { id } });
    return { action: 'MOVED', session };
  };

  const result = apply ? await prisma.$transaction(migrate, { timeout: 45_000 }) : await migrate(prisma);
  if (result.action === 'RECOVER' && apply && original.payment) {
    const verified = await verifyCashfreePayment(prisma, original.payment.id, { source: 'CASHFREE_LEGACY_MIGRATION' });
    return verified.matchesStoredTransaction ? 'RECOVERED' : 'PRESERVED';
  }
  if (result.session) {
    const checked = await inspectCheckoutSession(prisma, result.session, {
      source: 'CASHFREE_LEGACY_MIGRATION', close: true,
    });
    if (checked.ended) return 'REMOVED';
    if (checked.registration) return 'RECOVERED';
  }
  return result.action;
}
