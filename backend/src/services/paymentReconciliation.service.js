import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { fetchCashfreeOrderState } from './cashfree.service.js';
import { settleVerifiedPayment } from './paymentSettlement.service.js';

let running = false;
let cursor = null;

// Bounded, restart-safe sweep. FAILED is included because bank notifications can arrive late.
export async function reconcilePayments({ prisma = getPrismaClient(), fetchState = fetchCashfreeOrderState,
  settle = settleVerifiedPayment, limit = 50 } = {}) {
  if (running) return;
  running = true;
  try {
    const payments = await prisma.payment.findMany({
      where: { status: { in: ['PENDING', 'FAILED'] }, cashfreeOrderId: { not: null },
        ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' }, take: limit,
    });
    for (const payment of payments) {
      try {
        const state = await fetchState(payment.cashfreeOrderId);
        await settle({ orderId: payment.cashfreeOrderId, nextStatus: state.nextStatus,
          cfPaymentId: state.cfPaymentId, paymentAmount: state.paymentAmount,
          paymentTime: state.paymentTime, verificationSource: 'CASHFREE_RECONCILIATION' });
      } catch (err) {
        console.warn(`[payment-reconciliation] ${payment.id}: ${err.message}`);
      }
      cursor = payment.id;
    }
    if (payments.length < limit) cursor = null;
    return payments.length;
  } finally { running = false; }
}

export function startPaymentReconciliation() {
  if (!env.isDatabaseConfigured || !env.isCashfreeConfigured) return () => {};
  const run = () => reconcilePayments().catch((err) => console.warn('[payment-reconciliation]', err.message));
  void run();
  const timer = setInterval(run, 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
