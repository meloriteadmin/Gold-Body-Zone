import assert from 'node:assert/strict';
import { test } from 'node:test';

// Real PostgreSQL transactions and controllers; only Cashfree's network boundary is simulated.
test('registration recovery, delayed settlement, optional email and safe retries',
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.DIRECT_URL = process.env.TEST_DATABASE_URL;
    process.env.CASHFREE_APP_ID = 'test-only';
    process.env.CASHFREE_SECRET_KEY = 'test-only';
    process.env.CHECKOUT_TOKEN_SECRET = 'test-checkout-secret-at-least-32-characters';
    process.env.SMTP_HOST = '';
    const { getPrismaClient } = await import('../src/config/prisma.js');
    const { createPublicRegistration, retryRegistrationPayment, verifyPublicOrderPayment } = await import('../src/controllers/public.controller.js');
    const { createManualRegistration } = await import('../src/controllers/adminRegistrations.controller.js');
    const { settleVerifiedPayment } = await import('../src/services/paymentSettlement.service.js');
    const { reconcilePayments } = await import('../src/services/paymentReconciliation.service.js');
    const db = getPrismaClient();
    const orders = new Map();
    const originalFetch = globalThis.fetch;
    let postCount = 0;
    let losePostResponse = false;
    globalThis.fetch = async (url, options = {}) => {
      const path = new URL(url).pathname;
      if (options.method === 'POST' && path.endsWith('/orders')) {
        postCount++;
        const body = JSON.parse(options.body);
        assert.ok(!('customer_email' in body.customer_details), 'email-less checkout omits email');
        orders.set(body.order_id, { order_id: body.order_id, order_status: 'ACTIVE',
          order_amount: body.order_amount, order_currency: 'INR', payment_session_id: `session-${body.order_id}`, payments: [] });
        if (losePostResponse) { losePostResponse = false; throw new Error('connection lost after creation'); }
        return Response.json(orders.get(body.order_id));
      }
      const orderId = path.split('/orders/')[1]?.split('/')[0];
      const order = orders.get(orderId);
      if (!order) return Response.json({ message: 'Not found' }, { status: 404 });
      if (options.method === 'PATCH') {
        assert.equal(JSON.parse(options.body).order_status, 'TERMINATED');
        order.order_status = 'TERMINATED';
      }
      return Response.json(path.endsWith('/payments') ? order.payments : order);
    };
    const invoke = async (controller, body, params = {}) => {
      let result, error;
      await controller({ body, params, headers: {} }, {
        status() { return this; }, json(value) { result = value; return this; },
      }, (err) => { error = err; });
      if (error) throw error;
      return result;
    };
    const competition = await db.competition.create({ data: {
      slug: `recovery-${Date.now()}`, name: 'Payment Recovery Test', competitionType: 'Bodybuilding',
      genderEligibility: 'MALE_ONLY', registrationFee: 300, isPublished: true,
      isRegistrationClosed: false, eventDate: new Date('2099-01-01'),
    } });
    try {
      const category = await db.competitionCategory.create({ data: {
        competitionId: competition.id, name: 'Open', gender: 'MALE',
      } });
      const input = { competitionId: competition.id, categoryId: category.id,
        participantName: 'Recovery Athlete', mobileNumber: '9876543210', gender: 'MALE', age: 25,
        heightCm: 175, weightKg: 70, district: 'Nashik', representingType: 'INDIVIDUAL' };
      let first, renewed;
      await t.test('email omitted; abandoned checkout resumes without the original token', async () => {
        first = await invoke(createPublicRegistration, input);
        assert.equal((await db.registration.findUnique({ where: { id: first.registration.id } })).email, null);
        await db.registration.update({
          where: { id: first.registration.id }, data: { email: 'legacy@example.invalid' },
        });
        const resumed = await invoke(createPublicRegistration, input);
        assert.equal(resumed.registration.id, first.registration.id);
        assert.equal(resumed.cashfree.orderId, first.cashfree.orderId);
        assert.equal(postCount, 1);
        await db.registration.update({ where: { id: first.registration.id }, data: { email: null } });
      });
      await t.test('pending bank attempt blocks another checkout and offline collection', async () => {
        orders.get(first.cashfree.orderId).payments = [{ payment_status: 'PENDING', payment_amount: 300 }];
        const retry = await invoke(retryRegistrationPayment, { statusToken: first.statusToken }, { id: first.registration.id });
        assert.equal(retry.cashfree.paymentSessionId, null);
        await assert.rejects(invoke(createManualRegistration, { ...input, paymentMethod: 'CASH' }), /still active/);
        assert.equal(postCount, 1);
      });
      await t.test('expired order renews once under concurrent retries; response timeout recovers same order', async () => {
        Object.assign(orders.get(first.cashfree.orderId), { order_status: 'EXPIRED', payments: [] });
        losePostResponse = true;
        const retries = await Promise.all(Array.from({ length: 2 }, () =>
          invoke(retryRegistrationPayment, { statusToken: first.statusToken }, { id: first.registration.id })));
        renewed = retries[0];
        assert.equal(retries[0].cashfree.orderId, retries[1].cashfree.orderId);
        assert.notEqual(renewed.cashfree.orderId, first.cashfree.orderId);
        assert.equal(postCount, 2);
        assert.ok(await db.paymentOrder.findUnique({ where: { orderId: first.cashfree.orderId } }));
      });
      await t.test('old failure cannot downgrade the replacement order', async () => {
        await settleVerifiedPayment({ orderId: first.cashfree.orderId, nextStatus: 'FAILED', verificationSource: 'TEST' });
        const reg = await db.registration.findUnique({ where: { id: first.registration.id } });
        assert.equal(reg.paymentStatus, 'PENDING');
      });
      await t.test('background reconciliation confirms debit after the browser has gone away', async () => {
        Object.assign(orders.get(renewed.cashfree.orderId), { order_status: 'PAID', payments: [
          { payment_status: 'SUCCESS', payment_amount: 300, cf_payment_id: `paid-${Date.now()}` },
        ] });
        await reconcilePayments();
        const reg = await db.registration.findUnique({ where: { id: first.registration.id } });
        assert.equal(reg.paymentStatus, 'PAID');
        assert.equal(reg.registrationStatus, 'CONFIRMED');
        const recovered = await invoke(createPublicRegistration, input);
        assert.equal(recovered.alreadyPaid, true);
        assert.equal(recovered.cashfree.paymentSessionId, null);
        const oldLink = await invoke(verifyPublicOrderPayment, { orderId: first.cashfree.orderId, statusToken: first.statusToken });
        assert.equal(oldLink.registration.paymentStatus, 'PAID');
        assert.equal(await db.registration.count({ where: { competitionId: competition.id } }), 1);
      });
      await t.test('failure remains unenrolled; delayed success wins over duplicate failure', async () => {
        const second = await invoke(createPublicRegistration, { ...input, mobileNumber: '9876543211', participantName: 'Second Athlete' });
        await settleVerifiedPayment({ orderId: second.cashfree.orderId, nextStatus: 'FAILED', verificationSource: 'TEST' });
        let reg = await db.registration.findUnique({ where: { id: second.registration.id } });
        assert.equal(reg.registrationStatus, 'PENDING');
        assert.equal(reg.paymentStatus, 'FAILED');
        await assert.rejects(settleVerifiedPayment({ orderId: second.cashfree.orderId, nextStatus: 'PAID', paymentAmount: 1, verificationSource: 'TEST' }), /amount/);
        await Promise.all([
          settleVerifiedPayment({ orderId: second.cashfree.orderId, nextStatus: 'PAID', paymentAmount: 300, cfPaymentId: 'recovery-second-payment', verificationSource: 'TEST' }),
          settleVerifiedPayment({ orderId: second.cashfree.orderId, nextStatus: 'FAILED', verificationSource: 'TEST' }),
        ]);
        reg = await db.registration.findUnique({ where: { id: second.registration.id } });
        assert.equal(reg.registrationStatus, 'CONFIRMED');
        assert.equal(reg.paymentStatus, 'PAID');
      });
      await t.test('concurrent email-less submissions cannot create duplicate registrations', async () => {
        const body = { ...input, mobileNumber: '9876543212', participantName: 'Third Athlete' };
        const results = await Promise.allSettled([invoke(createPublicRegistration, body), invoke(createPublicRegistration, body)]);
        assert.ok(results.some((r) => r.status === 'fulfilled'));
        assert.equal(await db.registration.count({ where: { competitionId: competition.id, mobileNumber: body.mobileNumber } }), 1);
      });
      await t.test('manual enrollment after an expired checkout preserves its payment history', async () => {
        const body = { ...input, mobileNumber: '9876543214', participantName: 'Expired Athlete' };
        const pending = await invoke(createPublicRegistration, body);
        const previousPayment = await db.payment.findUnique({ where: { registrationId: pending.registration.id } });
        orders.get(pending.cashfree.orderId).order_status = 'EXPIRED';
        const manual = await invoke(createManualRegistration, { ...body, paymentMethod: 'CASH', offlineConfirmed: true });
        assert.equal(manual.registration.id, pending.registration.id);
        assert.equal(manual.registration.paymentStatus, 'PAID');
        const currentPayment = await db.payment.findUnique({ where: { registrationId: pending.registration.id } });
        assert.equal(currentPayment.id, previousPayment.id);
        assert.ok(await db.paymentOrder.findUnique({ where: { orderId: pending.cashfree.orderId } }));
        await settleVerifiedPayment({ orderId: pending.cashfree.orderId, nextStatus: 'FAILED', verificationSource: 'TEST' });
        assert.equal((await db.payment.findUnique({ where: { id: currentPayment.id } })).status, 'PAID');
      });
      await t.test('admin can close abandoned online checkout before manual cash enrollment', async () => {
        const body = { ...input, mobileNumber: '9876543215', participantName: 'Abandoned Athlete' };
        const pending = await invoke(createPublicRegistration, body);
        const manual = await invoke(createManualRegistration, { ...body, paymentMethod: 'CASH', offlineConfirmed: true });
        assert.equal(orders.get(pending.cashfree.orderId).order_status, 'TERMINATED');
        assert.equal(manual.registration.id, pending.registration.id);
        assert.equal(manual.registration.paymentStatus, 'PAID');
      });
      await t.test('shared numbers and repeat entries each get their own checkout', async () => {
        const other = await invoke(createPublicRegistration, { ...input, participantName: 'Shared Phone Athlete' });
        assert.notEqual(other.registration.id, first.registration.id);
        const newEntryId = 'da41c5dd-b1d2-47a8-a4cd-1f16f45b2f13';
        const makeRepeat = () => invoke(createPublicRegistration, { ...input, newEntryId });
        const [repeat, replay] = await Promise.all([makeRepeat(), makeRepeat()]);
        assert.notEqual(repeat.registration.id, first.registration.id);
        assert.equal(repeat.registration.id, replay.registration.id);
        assert.equal(repeat.cashfree.orderId, replay.cashfree.orderId);
        await assert.rejects(invoke(createPublicRegistration, { ...input, newEntryId, participantName: 'Someone Else' }), /separate registration/);
        const resumed = await invoke(createPublicRegistration, { ...input, statusToken: repeat.statusToken });
        assert.equal(resumed.registration.id, repeat.registration.id);
        const manual = await invoke(createManualRegistration, { ...input, separateEntry: true, paymentMethod: 'CASH' });
        assert.notEqual(manual.registration.id, first.registration.id);
        assert.equal(manual.registration.paymentStatus, 'PAID');
      });
      await t.test('administrator can enroll an unpaid participant without email', async () => {
        const manual = await invoke(createManualRegistration, { ...input, mobileNumber: '9876543213',
          participantName: 'Manual Athlete', paymentMethod: 'CASH', offlineConfirmed: true });
        assert.equal(manual.registration.paymentStatus, 'PAID');
        assert.equal(manual.registration.registrationStatus, 'CONFIRMED');
        assert.equal(manual.registration.email, null);
      });
    } finally {
      globalThis.fetch = originalFetch;
      await db.registration.deleteMany({ where: { competitionId: competition.id } });
      await db.competitionCategory.deleteMany({ where: { competitionId: competition.id } });
      await db.competition.delete({ where: { id: competition.id } });
      await db.$disconnect();
    }
  });
