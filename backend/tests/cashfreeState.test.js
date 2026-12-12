import assert from 'node:assert/strict';
import { test } from 'node:test';
import { env } from '../src/config/env.js';
import { fetchCashfreeOrderState, createCashfreeOrder } from '../src/services/cashfree.service.js';
import { validatePublicRegistration } from '../src/utils/registrationValidation.js';
import { verifyReturnedOrder } from '../../frontend/src/utils/paymentReturn.js';

test('Cashfree attempt aggregation never mistakes pending or unavailable state for failure', async (t) => {
  const original = globalThis.fetch;
  const previous = [env.cashfreeAppId, env.cashfreeSecretKey];
  env.cashfreeAppId = 'test-only'; env.cashfreeSecretKey = 'test-only';
  let attempts = [];
  let unavailable = false;
  let orderStatus = 'ACTIVE';
  globalThis.fetch = async (url) => String(url).endsWith('/payments')
    ? unavailable ? Response.json({}, { status: 503 }) : Response.json(attempts)
    : Response.json({ order_id: 'order-test', order_status: orderStatus, order_amount: 300, order_currency: 'INR' });
  try {
    await t.test('successful attempt wins regardless of response order', async () => {
      attempts = [{ payment_status: 'FAILED' }, { payment_status: 'SUCCESS', payment_amount: 300, cf_payment_id: 'success' }];
      const state = await fetchCashfreeOrderState('order-test');
      assert.equal(state.nextStatus, 'PAID'); assert.equal(state.cfPaymentId, 'success');
    });
    await t.test('pending attempt wins over a failed attempt', async () => {
      attempts = [{ payment_status: 'FAILED' }, { payment_status: 'PENDING' }];
      const state = await fetchCashfreeOrderState('order-test');
      assert.equal(state.nextStatus, 'PENDING'); assert.equal(state.hasPendingAttempt, true);
    });
    await t.test('unreachable attempt history fails closed', async () => {
      unavailable = true;
      await assert.rejects(fetchCashfreeOrderState('order-test'));
    });
    await t.test('a paid order confirms even when attempt history is down or stale', async () => {
      orderStatus = 'PAID';
      attempts = [{ payment_status: 'FAILED', payment_amount: 1, cf_payment_id: 'failed-attempt' }];
      for (const historyUnavailable of [true, false]) {
        unavailable = historyUnavailable;
        const state = await fetchCashfreeOrderState('order-test');
        assert.equal(state.nextStatus, 'PAID');
        assert.equal(state.paymentAmount, 300);
        assert.equal(state.cfPaymentId, null);
      }
    });
    await t.test('optional email is omitted from gateway payload', async () => {
      globalThis.fetch = async (_url, options) => {
        assert.equal('customer_email' in JSON.parse(options.body).customer_details, false);
        return Response.json({ order_id: 'order-test', payment_session_id: 'session' });
      };
      await createCashfreeOrder({ orderId: 'order-test', amount: 300, customerId: 'customer', customerName: 'Athlete', customerPhone: '9876543210' });
    });
  } finally { globalThis.fetch = original; [env.cashfreeAppId, env.cashfreeSecretKey] = previous; }
});

test('email-less validation retains validation for supplied emails', () => {
  const input = { competitionId: 'comp', categoryId: 'cat', participantName: 'Athlete',
    mobileNumber: '9876543210', age: 25, gender: 'MALE', heightCm: 175, weightKg: 70,
    district: 'Nashik', representingType: 'INDIVIDUAL' };
  for (const email of [undefined, '', '  ', null]) assert.equal(validatePublicRegistration({ ...input, email }).email, null);
  assert.throws(() => validatePublicRegistration({ ...input, email: 'broken' }), /email/);
});

test('return verification polls delayed success and bounds pending checks', async () => {
  let calls = 0;
  const result = await verifyReturnedOrder({ orderId: 'test', statusToken: 'token', maxAttempts: 3,
    wait: async () => {}, verifyOrderPayment: async () => ({ registration: ++calls === 3
      ? { paymentStatus: 'PAID', registrationStatus: 'CONFIRMED' }
      : { paymentStatus: 'PENDING', registrationStatus: 'PENDING' } }) });
  assert.equal(result.status, 'confirmed'); assert.equal(calls, 3);
  calls = 0;
  const pending = await verifyReturnedOrder({ orderId: 'test', statusToken: 'token', maxAttempts: 3,
    wait: async () => {}, verifyOrderPayment: async () => { calls++; return { registration: { paymentStatus: 'PENDING' } }; } });
  assert.equal(calls, 3); assert.equal(pending.status, 'pending'); assert.match(pending.error, /do not pay again/);
});
