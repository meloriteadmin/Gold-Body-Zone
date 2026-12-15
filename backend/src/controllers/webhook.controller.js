import { findCheckoutSession, inspectCheckoutSession } from '../services/checkoutSession.service.js';
import { env } from '../config/env.js';
import { verifyCashfreeWebhookSignature } from '../services/cashfree.service.js';
import { getPrismaClient } from '../config/prisma.js';
import { findPaymentByOrder } from '../services/paymentLookup.service.js';
import { verifyCashfreePayment } from '../services/paymentSettlement.service.js';
import { recordVerifiedRefund } from '../services/refund.service.js';
import { HttpError } from '../utils/httpError.js';

export async function handleCashfreeWebhook(req, res, next) {
  try {
    if (!env.cashfreeSecretKey) {
      throw new HttpError(
        503,
        'Cashfree webhook verification is not configured yet.'
      );
    }

    const signature = req.headers['x-webhook-signature'];
    const timestamp = req.headers['x-webhook-timestamp'];

    const isValid = verifyCashfreeWebhookSignature(
      req.rawBody,
      timestamp,
      signature
    );

    if (!isValid) {
      throw new HttpError(401, 'Invalid Cashfree webhook signature.');
    }

    const eventType = String(req.body?.type || '').trim().toUpperCase();
    const isTestWebhook =
      eventType === 'TEST' ||
      eventType === 'TEST_WEBHOOK' ||
      eventType === 'WEBHOOK_TEST' ||
      Boolean(req.body?.data?.test_object);

    if (isTestWebhook) {
      return res.status(200).json({ received: true, test: true });
    }

    const orderId = req.body?.data?.order?.order_id || req.body?.data?.refund?.order_id;
    if (!orderId) {
      throw new HttpError(400, 'Missing Cashfree order_id in webhook payload.');
    }

    if (eventType.includes('REFUND')) {
      const refund = req.body?.data?.refund;
      if (!refund?.refund_id || refund.refund_amount === undefined || !refund.refund_status) {
        throw new HttpError(400, 'Incomplete Cashfree refund webhook.');
      }
      if (refund.order_id && refund.order_id !== orderId) {
        throw new HttpError(400, 'Cashfree refund webhook contains conflicting order IDs.');
      }
      await recordVerifiedRefund({
        orderId, refundId: String(refund.refund_id), amount: refund.refund_amount,
        status: refund.refund_status, providerRefundId: refund.cf_refund_id,
      });
      return res.status(200).json({ received: true });
    }

    const prisma = getPrismaClient();
    let payment = await findPaymentByOrder(prisma, orderId, { select: { id: true } });
    if (!payment) {
      const session = await findCheckoutSession(prisma, orderId);
      if (session) {
        const result = await inspectCheckoutSession(prisma, session, { source: 'CASHFREE_WEBHOOK' });
        if (!result.orderStatus && !result.registration && !result.ended) {
          throw new HttpError(503, 'Cashfree verification is temporarily unavailable.');
        }
        return res.status(200).json({ received: true });
      }
      payment = await findPaymentByOrder(prisma, orderId, { select: { id: true } });
      if (!payment && /^CF-[a-f0-9-]{36}$/i.test(orderId)) {
        return res.status(200).json({ received: true });
      }
      if (!payment) throw new HttpError(404, 'Matching payment order not found.');
    }
    // Signed webhooks wake up verification. Only the authenticated transaction
    // history can settle the order or establish that every attempt failed.
    const result = await verifyCashfreePayment(prisma, payment.id, { source: 'CASHFREE_WEBHOOK' });
    if (!result.available) throw new HttpError(503, 'Cashfree verification is temporarily unavailable.');

    return res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
}
