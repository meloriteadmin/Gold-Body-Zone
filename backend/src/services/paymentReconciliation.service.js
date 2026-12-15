import { CHECKOUT_MAX_AGE, inspectCheckoutSession, resumeCheckoutSession } from './checkoutSession.service.js';
import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { isCashfreeRateLimited } from './cashfree.service.js';
import { verifyCashfreePayment } from './paymentSettlement.service.js';

let running = false;

export async function reconcilePayments({ prisma = getPrismaClient(), limit = 50 } = {}) {
  if (running || isCashfreeRateLimited()) return 0;
  running = true;
  try {
    const deadline = Date.now() + 55_000;
    const sessions = await prisma.checkoutSession.findMany({
      orderBy: [{ checkedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: limit,
    });
    let checked = 0;
    for (const session of sessions) {
      if (isCashfreeRateLimited() || Date.now() >= deadline - 20_000) break;
      try {
        const close = Date.now() - session.createdAt.getTime() >= CHECKOUT_MAX_AGE;
        const result = await inspectCheckoutSession(prisma, session, { source: 'CASHFREE_RECONCILIATION', close });
        if (!close && result.missingReservation && session.returnUrl) {
          await resumeCheckoutSession(prisma, session);
        }
        checked++;
      } catch (error) {
        await prisma.checkoutSession.updateMany({
          where: { id: session.id }, data: { checkedAt: new Date() },
        });
        console.warn('[checkout-reconciliation]', session.id, error.statusCode || error.code || 'verification error');
      }
    }
    const payments = await prisma.payment.findMany({
      where: { OR: [{ cashfreeOrderId: { not: null } }, { previousOrders: { some: {} } }] },
      orderBy: [{ cashfreeCheckedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      select: { id: true },
      take: limit,
    });
    for (const { id } of payments) {
      if (isCashfreeRateLimited() || Date.now() >= deadline) break;
      try {
        await verifyCashfreePayment(prisma, id, { source: 'CASHFREE_RECONCILIATION' });
        checked++;
      } catch (err) {
        console.warn(`[payment-reconciliation] ${id}: ${err.message}`);
      }
    }
    return checked;
  } finally {
    running = false;
  }
}

export function startPaymentReconciliation() {
  if (!env.isDatabaseConfigured || !env.isCashfreeConfigured) return () => {};
  const run = () => reconcilePayments().catch((err) => console.warn('[payment-reconciliation]', err.message));
  void run();
  const timer = setInterval(run, 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
