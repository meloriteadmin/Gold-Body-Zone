import assert from 'node:assert/strict';
import { test } from 'node:test';
import { env } from '../src/config/env.js';
import { fetchCashfreeOrderState, createCashfreeOrder, inspectCashfreeOrder, isCashfreeRateLimited } from '../src/services/cashfree.service.js';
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
    ? unavailable ? Response.json({}, { status: 503 }) : Response.json(attempts.map((attempt) => ({ order_id: 'order-test', payment_currency: 'INR', ...attempt })))
    : Response.json({ order_id: 'order-test', order_status: orderStatus, order_amount: 300, order_currency: 'INR' });
  try {
    await t.test('successful attempt wins regardless of response order', async () => {
      attempts = [{ payment_status: 'FAILED' }, { payment_status: 'SUCCESS', payment_amount: 300, cf_payment_id: 'success' }];
      const state = await fetchCashfreeOrderState('order-test');
      assert.equal(state.nextStatus, 'PAID'); assert.equal(state.transactions[0].id, 'success');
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
    await t.test('a paid order needs successful transaction evidence', async () => {
      orderStatus = 'PAID';
      attempts = [{ payment_status: 'FAILED', payment_amount: 1, cf_payment_id: 'failed-attempt' }];
      unavailable = true;
      await assert.rejects(fetchCashfreeOrderState('order-test'));
      unavailable = false;
      const state = await fetchCashfreeOrderState('order-test');
      assert.equal(state.nextStatus, 'PENDING');
      assert.equal(state.canPay, false);
      assert.deepEqual(state.transactions, []);
      assert.ok(state.issues.includes('PAID_ORDER_WITHOUT_SUCCESS'));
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
    wait: async () => {}, verifyOrderPayment: async () => ({ orderId: 'test', registration: ++calls === 3
      ? { id: 'reg', paymentStatus: 'PAID', registrationStatus: 'CONFIRMED' }
      : { id: 'reg', paymentStatus: 'PENDING', registrationStatus: 'PENDING' } }) });
  assert.equal(result.status, 'confirmed'); assert.equal(calls, 3);
  calls = 0;
  const pending = await verifyReturnedOrder({ orderId: 'test', statusToken: 'token', maxAttempts: 3,
    wait: async () => {}, verifyOrderPayment: async () => { calls++; return { orderId: 'test', registration: { id: 'reg', paymentStatus: 'PENDING' } }; } });
  assert.equal(calls, 3); assert.equal(pending.status, 'pending'); assert.match(pending.error, /do not pay again/);
});

test('abandoned orders without attempts remain pending; invalid success evidence blocks retries', () => {
  const order = { order_id: 'order-a', order_status: 'EXPIRED', order_amount: 300, order_currency: 'INR' };
  const attempt = { order_id: 'order-a', cf_payment_id: '123', payment_status: 'SUCCESS',
    payment_amount: 300, payment_currency: 'INR' };
  assert.equal(inspectCashfreeOrder('order-a', order, []).nextStatus, 'PENDING');
  assert.equal(inspectCashfreeOrder('order-a', order, []).canPay, true);
  for (const change of [{ payment_currency: 'USD' }, { order_id: 'order-b' },
    { cf_payment_id: null }, { payment_amount: undefined }, { payment_amount: 300.001 }, { is_captured: false }]) {
    const state = inspectCashfreeOrder('order-a', order, [{ ...attempt, ...change }]);
    assert.equal(state.nextStatus, 'PENDING');
    assert.equal(state.canPay, false);
    assert.deepEqual(state.transactions, []);
  }
});

test('HTTP 429 stops additional gateway checks during Retry-After', async () => {
  const original = globalThis.fetch;
  const previous = [env.cashfreeAppId, env.cashfreeSecretKey];
  env.cashfreeAppId = 'test-only';
  env.cashfreeSecretKey = 'test-only';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({}, { status: 429, headers: { 'Retry-After': '2' } });
  };
  try {
    await assert.rejects(fetchCashfreeOrderState('rate-limited'), { statusCode: 429 });
    assert.equal(isCashfreeRateLimited(), true);
    const firstCallCount = calls;
    await assert.rejects(fetchCashfreeOrderState('another-order'), { statusCode: 429 });
    assert.equal(calls, firstCallCount);
  } finally {
    globalThis.fetch = original;
    [env.cashfreeAppId, env.cashfreeSecretKey] = previous;
  }
});
