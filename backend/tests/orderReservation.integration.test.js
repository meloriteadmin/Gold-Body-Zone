import assert from 'node:assert/strict';
import { test } from 'node:test';

test('first payment requests reserve one stable Cashfree order under concurrency',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.DIRECT_URL = process.env.TEST_DATABASE_URL;
    process.env.CASHFREE_ENV = 'sandbox';
    process.env.CASHFREE_APP_ID = 'sandbox-test-id';
    process.env.CASHFREE_SECRET_KEY = 'sandbox-test-secret';
    process.env.CHECKOUT_TOKEN_SECRET = 'test-checkout-token-secret-at-least-32-chars';
    process.env.PUBLIC_APP_URL = 'http://localhost:5173';
    const { getPrismaClient } = await import('../src/config/prisma.js');
    const { createPublicRegistration, retryRegistrationPayment } = await import('../src/controllers/public.controller.js');
    const db = getPrismaClient();
    const originalFetch = globalThis.fetch;
    let postCount = 0;
    let createdOrder = null;
    let simulatePostTimeout = false;
    globalThis.fetch = async (url, options = {}) => {
      if (options.method === 'POST' && String(url).endsWith('/orders')) {
        postCount++;
        const body = JSON.parse(options.body);
        assert.equal(options.headers['x-idempotency-key'], body.order_id.slice(3));
        await new Promise((resolve) => setTimeout(resolve, 80));
        createdOrder = body.order_id;
        if (simulatePostTimeout) throw new Error('Simulated lost response after remote order creation');
        return { ok: true, text: async () => JSON.stringify({
          order_id: body.order_id, payment_session_id: 'session-test', order_status: 'ACTIVE',
        }) };
      }
      if (String(url).includes('/orders/') && !String(url).endsWith('/payments')) {
        if (!createdOrder || !String(url).endsWith(createdOrder)) return Response.json({}, { status: 404 });
        return { ok: true, text: async () => JSON.stringify({
          order_id: createdOrder, order_status: 'ACTIVE', order_amount: 100, order_currency: 'INR',
          payment_session_id: 'session-test',
        }) };
      }
      return { ok: true, text: async () => '[]' };
    };

    const competition = await db.competition.create({ data: {
      slug: `order-lock-${Date.now()}`, name: 'Order lock test',
      competitionType: 'Bodybuilding', genderEligibility: 'MALE_ONLY',
      registrationFee: 100, isPublished: true,
    } });
    try {
      const category = await db.competitionCategory.create({ data: {
        competitionId: competition.id, name: 'Test', gender: 'MALE',
      } });
      const input = {
        competitionId: competition.id, categoryId: category.id, participantName: 'Test Athlete',
        mobileNumber: '9999999999', gender: 'MALE', age: 25, heightCm: 175, weightKg: 75,
        district: 'Nashik', gymName: 'Test Gym', representingType: 'GYM',
      };
      const call = (controller, body, params = {}) => new Promise((resolve, reject) => {
        controller({ params, body, headers: {} }, {
          status() { return this; }, json(value) { resolve(value); return this; },
        }, reject);
      });

      const results = await Promise.allSettled(Array.from({ length: 4 }, () => call(createPublicRegistration, input)));
      const first = results.find((result) => result.status === 'fulfilled')?.value;
      assert.ok(first, results.filter((result) => result.status === 'rejected').map((result) => result.reason.message).join('; '));
      assert.equal(postCount, 1);
      assert.equal(first.cashfree.orderId, `CF-${first.registration.id}`);
      assert.equal(await db.checkoutSession.count({ where: { competitionId: competition.id } }), 1);
      assert.equal(await db.registration.count({ where: { competitionId: competition.id } }), 0);

      const retry = () => call(retryRegistrationPayment, { statusToken: first.statusToken }, { id: first.registration.id });
      const [a, b] = await Promise.all([retry(), retry()]);
      assert.equal(a.cashfree.orderId, b.cashfree.orderId);
      assert.equal(postCount, 1);

      simulatePostTimeout = true;
      const recovered = await call(createPublicRegistration, { ...input, participantName: 'Second Athlete' });
      assert.equal(recovered.cashfree.paymentSessionId, 'session-test');
      assert.equal(recovered.cashfree.orderId, `CF-${recovered.registration.id}`);
      assert.equal(await db.registration.count({ where: { competitionId: competition.id } }), 0);
      assert.equal(postCount, 2);
    } finally {
      globalThis.fetch = originalFetch;
      await db.checkoutSession.deleteMany({ where: { competitionId: competition.id } });
      await db.competition.delete({ where: { id: competition.id } });
      await db.$disconnect();
    }
  });
