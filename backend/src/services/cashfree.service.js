import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

const CASHFREE_API_VERSION = '2026-01-01';
export const PUBLIC_ORDER_RESERVED = 'CASHFREE_PUBLIC_ORDER_RESERVED';
export const MANUAL_ORDER_RESERVED = 'CASHFREE_MANUAL_ORDER_RESERVED';

export function cashfreeIdempotencyKey(value) {
  const hash = crypto.createHash('sha256').update(value).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function getCashfreeBaseUrl() {
  return env.cashfreeEnv === 'production'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';
}

function getCheckoutTokenSecret() {
  const seed = env.checkoutTokenSecret;
  if (!seed) {
    throw new HttpError(503, 'Server security configuration is missing.');
  }
  return crypto
    .createHash('sha256')
    .update(`checkout-status:${seed}`)
    .digest();
}

export function createCheckoutStatusToken(registrationId, orderId) {
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const payload = `${registrationId}:${orderId}:${exp}`;
  const sig = crypto
    .createHmac('sha256', getCheckoutTokenSecret())
    .update(payload)
    .digest('hex');
  return `${exp}.${sig}`;
}

export function verifyCheckoutStatusToken(token, registrationId, orderId) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return false;
  }
  const [expStr, sig] = token.split('.');
  const exp = Number.parseInt(expStr, 10);
  if (Number.isNaN(exp) || Date.now() > exp || !sig) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', getCheckoutTokenSecret())
    .update(`${registrationId}:${orderId}:${exp}`)
    .digest('hex');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function buildCashfreeOrderId(registrationCode) {
  const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const safeCode = String(registrationCode || 'REG').replace(/[^a-zA-Z0-9_-]/g, '');
  return `CF-${safeCode}-${randomSuffix}`;
}

export function verifyCashfreeWebhookSignature(rawBody, timestamp, signature) {
  if (!rawBody || !timestamp || !signature || !env.cashfreeSecretKey) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', env.cashfreeSecretKey)
    .update(`${timestamp}${rawBody}`)
    .digest('base64');

  const sigBuf = Buffer.from(String(signature));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuf, expBuf);
}

let rateLimitedUntil = 0;
const orderChecks = new Map();

export function isCashfreeRateLimited() {
  return Date.now() < rateLimitedUntil;
}

async function cashfreeRequest(path, { method = 'GET', body, idempotencyKey } = {}) {
  if (!env.isCashfreeConfigured) {
    throw new HttpError(
      503,
      'Cashfree payment gateway credentials are not configured yet.'
    );
  }

  if (isCashfreeRateLimited()) {
    throw new HttpError(429, 'Cashfree is rate limited. Please check payment again shortly.');
  }

  let response;
  try {
    response = await fetch(`${getCashfreeBaseUrl()}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': CASHFREE_API_VERSION,
        'x-client-id': env.cashfreeAppId,
        'x-client-secret': env.cashfreeSecretKey,
        ...(idempotencyKey ? { 'x-idempotency-key': idempotencyKey } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, 'Cashfree gateway is temporarily unreachable. Please retry or check the existing order.');
  }

  let data = null;
  let rawText = '';
  if (typeof response.text === 'function') {
    rawText = await response.text().catch(() => '');
    try {
      data = JSON.parse(rawText);
    } catch {
      // Non-JSON response
    }
  } else if (typeof response.json === 'function') {
    data = await response.json().catch(() => null);
  }

  if (response.status === 429) {
    const retryAfter = response.headers?.get('retry-after');
    const delay = retryAfter && /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - Date.now();
    rateLimitedUntil = Date.now() + (delay >= 0 ? Math.max(1000, delay) : 60_000);
    throw new HttpError(429, 'Cashfree is rate limited. Please check payment again shortly.');
  }

  if (!response.ok) {
    const errorMsg =
      data?.message ||
      (rawText && (rawText.includes('<HTML') || rawText.includes('<html'))
        ? `Cashfree gateway error (HTTP ${response.status})`
        : rawText.slice(0, 150)) ||
      'Cashfree gateway request failed.';

    throw new HttpError(
      response.status === 404 ? 404 : response.status >= 500 ? 502 : 400,
      errorMsg
    );
  }

  return data;
}

export async function createCashfreeOrder({
  orderId,
  amount,
  customerId,
  customerName,
  customerEmail,
  customerPhone,
  returnUrl,
  notifyUrl,
  idempotencyKey,
  expiresAt,
}) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < 1) {
    throw new HttpError(
      400,
      'Registration fee must be at least INR 1 before initiating online payment.'
    );
  }

  const sanitizedPhone = String(customerPhone || '').replace(/\D/g, '').slice(-10);

  const payload = {
    order_id: orderId,
    order_amount: Number(numericAmount.toFixed(2)),
    order_currency: 'INR',
    ...(expiresAt && { order_expiry_time: expiresAt.toISOString() }),
    customer_details: {
      customer_id: String(customerId).replace(/[^a-zA-Z0-9_-]/g, ''),
      customer_name: customerName,
      ...(customerEmail ? { customer_email: customerEmail } : {}),
      customer_phone: sanitizedPhone.length === 10 ? sanitizedPhone : '9999999999',
    },
    order_meta: {
      return_url: returnUrl,
      ...(notifyUrl ? { notify_url: notifyUrl } : {}),
    },
  };

  const data = await cashfreeRequest('/orders', {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
  if (data?.order_id !== orderId) {
    throw new HttpError(502, 'Cashfree did not return the expected payment order.');
  }

  return {
    cfOrderId: data.cf_order_id ? String(data.cf_order_id) : null,
    orderId: data.order_id,
    paymentSessionId: data.payment_session_id,
    orderStatus: data.order_status,
  };
}

const unsuccessfulStatuses = new Set(['FAILED', 'USER_DROPPED', 'CANCELLED', 'VOID']);
const knownOrderStatuses = new Set(['ACTIVE', 'PAID', 'EXPIRED', 'TERMINATED', 'TERMINATION_REQUESTED']);
const endedOrderStatuses = new Set(['EXPIRED', 'TERMINATED']);

export function toPaisa(amount) {
  const text = typeof amount === 'number' || typeof amount === 'string' || typeof amount?.toFixed === 'function'
    ? String(amount)
    : '';
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const [rupees, paisa = ''] = text.split('.');
  const result = Number(rupees) * 100 + Number(paisa.padEnd(2, '0'));
  return result > 0 ? result : null;
}

function transactionId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return /^[a-zA-Z0-9_-]{1,128}$/.test(String(value)) ? String(value) : null;
}

export function inspectCashfreeOrder(orderId, order, payments) {
  if (order?.order_id !== orderId || order.order_currency !== 'INR' ||
      !knownOrderStatuses.has(order.order_status) || !Array.isArray(payments)) {
    throw new HttpError(502, 'Cashfree order or transaction history could not be verified.');
  }

  const transactions = [];
  const attempts = [];
  const conflictingIds = new Set();
  const outcomes = new Map();
  const issues = [];
  let hasPendingAttempt = false;
  let hasUnsuccessfulAttempt = false;

  for (const payment of payments) {
    const status = payment?.payment_status;
    if (payment?.order_id !== orderId) {
      issues.push('TRANSACTION_ORDER_MISMATCH');
      continue;
    }
    const id = transactionId(payment.cf_payment_id);
    const amount = toPaisa(payment.payment_amount);
    if (id) {
      const attempt = { id, status: String(status || 'UNKNOWN'), amount,
        currency: typeof payment.payment_currency === 'string' ? payment.payment_currency : null };
      const comparison = JSON.stringify([attempt, payment.is_captured ?? null]);
      if (outcomes.has(id) && outcomes.get(id) !== comparison) conflictingIds.add(id);
      outcomes.set(id, comparison);
      attempts.push(attempt);
    }
    if (status === 'SUCCESS') {
      if (!id || amount === null || payment.payment_currency !== order.order_currency ||
          (payment.is_captured != null && payment.is_captured !== true)) {
        issues.push('INVALID_SUCCESS_EVIDENCE');
        continue;
      }
      const time = Date.parse(payment.payment_completion_time);
      transactions.push({
        orderId, id, amount, currency: payment.payment_currency,
        paidAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
      });
    } else if (unsuccessfulStatuses.has(status)) {
      hasUnsuccessfulAttempt = true;
    } else if (status !== 'NOT_ATTEMPTED') {
      // Unknown states also block retry until Cashfree gives a definitive result.
      hasPendingAttempt = true;
    }
  }
  if (conflictingIds.size) issues.push('DUPLICATE_TRANSACTION_DETAILS');
  const successes = transactions.filter(({ id }) => !conflictingIds.has(id));
  if (order.order_status === 'PAID' && !successes.length) {
    issues.push('PAID_ORDER_WITHOUT_SUCCESS');
  }

  const canPay = !successes.length && !issues.length && !hasPendingAttempt;
  const nextStatus = successes.length ? 'PAID'
    : canPay && hasUnsuccessfulAttempt ? 'FAILED' : 'PENDING';
  return {
    orderId, orderStatus: order.order_status, nextStatus, transactions: successes, attempts,
    issues: [...new Set(issues)], canPay, hasPendingAttempt,
    ended: endedOrderStatuses.has(order.order_status),
    paymentSessionId: order.payment_session_id || null,
    orderAmount: toPaisa(order.order_amount),
  };
}

export function fetchCashfreeOrderState(orderId) {
  const active = orderChecks.get(orderId);
  if (active) return active;

  const path = `/orders/${encodeURIComponent(orderId)}`;
  const order = cashfreeRequest(path).catch((error) => {
    if (error.statusCode === 404) error.cashfreeOrderMissing = true;
    throw error;
  });
  const history = cashfreeRequest(`${path}/payments`).catch((error) => ({ error }));
  const check = Promise.all([order, history])
    .then(([orderData, payments]) => {
      if (payments?.error) throw payments.error;
      return inspectCashfreeOrder(orderId, orderData, payments);
    })
    .finally(() => orderChecks.delete(orderId));
  orderChecks.set(orderId, check);
  return check;
}

export async function createCashfreeRefund({ orderId, refundId, amount, note, idempotencyKey }) {
  return cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/refunds`, {
    method: 'POST', idempotencyKey,
    body: { refund_id: refundId, refund_amount: amount, refund_note: note },
  });
}

export async function fetchCashfreeRefund(orderId, refundId) {
  return cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`);
}

export async function fetchCashfreeRefunds(orderId) {
  const result = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/refunds`);
  if (!Array.isArray(result)) throw new HttpError(502, 'Cashfree returned an invalid refund list.');
  return result;
}

export async function createCashfreeUpiQr({ paymentSessionId }) {
  const data = await cashfreeRequest('/orders/sessions', {
    method: 'POST',
    body: {
      payment_session_id: paymentSessionId,
      payment_method: {
        upi: {
          channel: 'qrcode',
        },
      },
    },
  });

  let qrDataUrl = null;
  const rawQrcode =
    data.data?.payload?.qrcode ||
    data.data?.payload ||
    data.data?.url ||
    null;

  if (typeof rawQrcode === 'string' && rawQrcode.startsWith('data:image/')) {
    qrDataUrl = rawQrcode;
  } else if (typeof rawQrcode === 'string' && (rawQrcode.startsWith('upi://') || rawQrcode.startsWith('http'))) {
    qrDataUrl = await QRCode.toDataURL(rawQrcode, {
      margin: 2,
      width: 320,
      color: { dark: '#000000', light: '#FFFFFF' },
    });
  } else if (typeof data.data?.payload === 'string') {
    qrDataUrl = await QRCode.toDataURL(data.data.payload, {
      margin: 2,
      width: 320,
      color: { dark: '#000000', light: '#FFFFFF' },
    });
  }

  return {
    action: data.action || 'custom',
    channel: data.channel || 'qrcode',
    cfPaymentId: data.cf_payment_id ? String(data.cf_payment_id) : null,
    qrDataUrl,
    rawPayload: data.data?.payload || null,
  };
}

export async function terminateCashfreeOrder(orderId) {
  return cashfreeRequest(`/orders/${encodeURIComponent(orderId)}`, {
    method: 'PATCH', body: { order_status: 'TERMINATED' },
  });
}
