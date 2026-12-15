import assert from 'node:assert/strict';
import { test } from 'node:test';

// Real PostgreSQL transactions and controllers; only Cashfree's network boundary is simulated.
test('registration recovery, delayed settlement, email-free checkout and safe retries',
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.DIRECT_URL = process.env.TEST_DATABASE_URL;
    process.env.CASHFREE_APP_ID = 'test-only';
    process.env.CASHFREE_SECRET_KEY = 'test-only';
    process.env.CHECKOUT_TOKEN_SECRET = 'test-checkout-secret-at-least-32-characters';
    const { getPrismaClient } = await import('../src/config/prisma.js');
    const { createPublicRegistration, retryRegistrationPayment, verifyPublicOrderPayment } = await import('../src/controllers/public.controller.js');
    const { createManualRegistration, verifyRegistrationPayment } = await import('../src/controllers/adminRegistrations.controller.js');
    const { getCompetition } = await import('../src/controllers/admin.controller.js');
    const { getCompetitionCategoryBoard } = await import('../src/services/participantAdmin.service.js');
    const { reconcilePayments } = await import('../src/services/paymentReconciliation.service.js');
    const db = getPrismaClient();
    const orders = new Map();
    const originalFetch = globalThis.fetch;
    let postCount = 0;
    let loseRemoteOrder = false;
    let qrCount = 0;
    globalThis.fetch = async (url, options = {}) => {
      const path = new URL(url).pathname;
      if (options.method === 'POST' && path.endsWith('/orders')) {
        postCount++;
        const body = JSON.parse(options.body);
        if ('customer_email' in body.customer_details) {
          assert.equal(body.customer_details.customer_email, 'synthetic@fixture.invalid');
        }
        if (loseRemoteOrder) throw new Error('connection lost before getting an order response');
        orders.set(body.order_id, { order_id: body.order_id, order_status: 'ACTIVE',
          order_amount: body.order_amount, order_currency: 'INR', payment_session_id: `session-${body.order_id}`, payments: [] });
        return Response.json(orders.get(body.order_id));
      }
      if (options.method === 'POST' && path.endsWith('/orders/sessions')) {
        qrCount++;
        const body = JSON.parse(options.body);
        assert.equal(body.payment_method.upi.channel, 'qrcode');
        assert.ok([...orders.values()].some((order) => order.payment_session_id === body.payment_session_id));
        return Response.json({ cf_payment_id: 'test-qr', data: { payload: 'upi://mock-test-only' } });
      }
      const orderId = path.split('/orders/')[1]?.split('/')[0];
      const order = orders.get(orderId);
      if (!order) return Response.json({ message: 'Not found' }, { status: 404 });
      if (options.method === 'PATCH') {
        assert.equal(JSON.parse(options.body).order_status, 'TERMINATED');
        order.order_status = 'TERMINATED';
      }
      if (path.endsWith('/payments') && order.historyUnavailable) return Response.json({}, { status: 503 });
      return Response.json(path.endsWith('/payments')
        ? order.payments.map((attempt) => ({ order_id: orderId, payment_currency: 'INR', ...attempt }))
        : order);
    };
    const invoke = async (controller, body, params = {}) => {
      let result, error;
      await controller({ body, params, headers: {}, admin: { id: 'payment-admin' } }, {
        status() { return this; }, json(value) { result = value; return this; },
      }, (err) => { error = err; });
      if (error) throw error;
      return result;
    };
    const verifyPublic = (checkout) => invoke(verifyPublicOrderPayment,
      { orderId: checkout.cashfree.orderId, statusToken: checkout.statusToken });
    const verifyAdmin = (checkout) => invoke(verifyRegistrationPayment, {}, { id: checkout.registration.id });
    const retry = (checkout) => invoke(retryRegistrationPayment,
      { statusToken: checkout.statusToken }, { id: checkout.registration.id });
    const setAttempts = (checkout, ...attempts) => { orders.get(checkout.cashfree.orderId).payments = attempts; };
    const success = (id, fields = {}) => ({ cf_payment_id: id, payment_status: 'SUCCESS', payment_amount: 300, ...fields });
    const failure = { cf_payment_id: 'unsuccessful', payment_status: 'FAILED', payment_amount: 300 };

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
      const counts = async () => Promise.all([
        db.registration.count({ where: { competitionId: competition.id } }),
        db.payment.count({ where: { registration: { competitionId: competition.id } } }),
        db.checkoutSession.count({ where: { competitionId: competition.id } }),
      ]);
      const { migrateLegacyCheckout } = await import('../src/services/legacyCheckoutMigration.service.js');
      const { handleCashfreeWebhook } = await import('../src/controllers/webhook.controller.js');
      const { createHmac, randomUUID } = await import('node:crypto');
      const webhook = async (orderId) => {
        const body = { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: orderId } } };
        const rawBody = Buffer.from(JSON.stringify(body));
        const timestamp = String(Date.now());
        const signature = createHmac('sha256', 'test-only').update(timestamp).update(rawBody).digest('base64');
        return new Promise((resolve, reject) => handleCashfreeWebhook({
          body, rawBody, headers: { 'x-webhook-signature': signature, 'x-webhook-timestamp': timestamp },
        }, { status() { return this; }, json: resolve }, reject));
      };
      await t.test('admin metrics and categories show 28 verified athletes out of 34 stored rows', async () => {
        const fixture = await db.competition.create({ data: {
          slug: 'dashboard-fixture-' + randomUUID(), name: 'Dashboard test',
          competitionType: 'Bodybuilding', isPublished: true, registrationFee: 300,
        } });
        try {
          const category = await db.competitionCategory.create({
            data: { competitionId: fixture.id, name: 'Open', gender: 'MALE' },
          });
          for (let index = 0; index < 34; index++) {
            const paid = index < 28;
            await db.registration.create({ data: {
              ...input, competitionId: fixture.id, categoryId: category.id, gymName: 'Synthetic Gym',
              participantName: `Fixture Athlete ${index}`, registrationCode: 'FIXTURE-' + randomUUID(),
              registrationStatus: paid ? 'CONFIRMED' : 'PENDING',
              paymentStatus: paid ? 'PAID' : 'FAILED',
              ...(paid && { payment: { create: { amount: 300, status: 'PAID', verificationSource: 'ADMIN_MANUAL' } } }),
            } });
          }
          const dashboard = await invoke(getCompetition, {}, { id: fixture.id });
          assert.deepEqual(dashboard.competition.registrationStats, {
            total: 28, confirmed: 28, paid: 28, totalRevenue: 8400,
          });
          assert.equal(dashboard.registrations.length, 28);
          assert.equal(dashboard.payments.length, 28);
          const board = await getCompetitionCategoryBoard(fixture.id);
          assert.equal(board.categories[0].summary.total, 28);
        } finally {
          await db.registration.deleteMany({ where: { competitionId: fixture.id } });
          await db.competition.delete({ where: { id: fixture.id } });
        }
      });

      let first;
      let replacement;
      await t.test('new checkout has no registration code or permanent registration/payment', async () => {
        first = await invoke(createPublicRegistration, input);
        assert.equal(first.registration.registrationCode, null);
        assert.deepEqual(await counts(), [0, 0, 1]);
        await assert.rejects(invoke(verifyPublicOrderPayment, { orderId: first.cashfree.orderId }), { statusCode: 403 });
        await assert.rejects(invoke(createPublicRegistration, input), /verifying your payment/);
        assert.equal(postCount, 1);
      });

      await t.test('failed order is terminated before an age correction opens another order', async () => {
        setAttempts(first, { ...failure, payment_status: 'USER_DROPPED' });
        assert.equal((await verifyPublic(first)).registration.paymentStatus, 'FAILED');
        replacement = await invoke(createPublicRegistration, { ...input, age: 26 });
        assert.equal(orders.get(first.cashfree.orderId).order_status, 'TERMINATED');
        assert.notEqual(replacement.cashfree.orderId, first.cashfree.orderId);
        assert.equal((await verifyPublic(first)).ended, true);
        assert.deepEqual(await counts(), [0, 0, 1]);
      });

      await t.test('processing, unknown and invalid payment evidence block replacement and cash', async () => {
        const order = orders.get(replacement.cashfree.orderId);
        for (const attempt of [
          { payment_status: 'PENDING' }, success('wrong-amount', { payment_amount: 1 }),
          success('wrong-currency', { payment_currency: 'USD' }),
          success('wrong-order', { order_id: 'unrelated' }),
          success('missing-id', { cf_payment_id: null }),
        ]) {
          setAttempts(replacement, attempt);
          assert.equal((await verifyPublic(replacement)).registration.paymentStatus, 'PENDING');
          assert.equal((await retry(replacement)).cashfree.paymentSessionId, null);
        }
        order.historyUnavailable = true;
        await assert.rejects(invoke(createPublicRegistration, input), /verifying your payment/);
        await assert.rejects(invoke(createManualRegistration, { ...input, paymentMethod: 'CASH', offlineConfirmed: true }), /verifying your payment/);
        assert.equal(postCount, 2);
        order.historyUnavailable = false;
      });

      await t.test('delayed payment, webhook replay and reconciliation create one paid athlete', async () => {
        orders.get(replacement.cashfree.orderId).order_status = 'PAID';
        setAttempts(replacement, failure, success('delayed-payment-' + randomUUID()));
        await Promise.all([webhook(replacement.cashfree.orderId), webhook(replacement.cashfree.orderId),
          verifyPublic(replacement), reconcilePayments()]);
        assert.deepEqual(await counts(), [1, 1, 0]);
        const settled = await verifyPublic(replacement);
        assert.equal(settled.registration.paymentStatus, 'PAID');
        const row = await db.registration.findUnique({ where: { id: replacement.registration.id } });
        assert.equal(row.age, 26);
        assert.ok(row.registrationCode);
        assert.equal(row.verifiedAt, null, 'payment does not check in the athlete');
        setAttempts(replacement, failure);
        await webhook(replacement.cashfree.orderId);
        assert.equal((await verifyPublic(replacement)).registration.paymentStatus, 'PAID');
        await assert.rejects(invoke(createPublicRegistration, input), /already registered/);
      });

      await t.test('creation timeout preserves the order ID, then expired reservations free capacity', async () => {
        await db.competition.update({ where: { id: competition.id }, data: { maxParticipants: 2 } });
        loseRemoteOrder = true;
        const uncertain = await invoke(createPublicRegistration, { ...input, participantName: 'Shared Phone Athlete' });
        loseRemoteOrder = false;
        assert.equal(uncertain.cashfree.paymentSessionId, null);
        const resumes = await Promise.all([retry(uncertain), retry(uncertain)]);
        assert.ok(resumes.every((item) => item.cashfree.orderId === uncertain.cashfree.orderId && item.cashfree.paymentSessionId));
        const tooMany = { ...input, participantName: 'Capacity Athlete' };
        await assert.rejects(invoke(createPublicRegistration, tooMany), /maximum participant limit/);
        orders.get(uncertain.cashfree.orderId).order_status = 'EXPIRED';
        await reconcilePayments();
        assert.deepEqual(await counts(), [1, 1, 0]);
        const checkout = await invoke(createPublicRegistration, tooMany);
        assert.ok(checkout.cashfree.paymentSessionId);
        await db.competition.update({ where: { id: competition.id }, data: { maxParticipants: null } });
      });

      await t.test('UPI QR is temporary, and authorized cash closes its active order', async () => {
        const body = { ...input, participantName: 'Manual QR Athlete' };
        const online = await invoke(createManualRegistration, { ...body, paymentMethod: 'UPI' });
        assert.equal(qrCount, 1);
        assert.ok(online.upiQr.qrDataUrl);
        assert.equal(await db.registration.findUnique({ where: { id: online.registration.id } }), null);
        assert.equal((await verifyAdmin(online)).isPaid, false);
        await assert.rejects(invoke(createManualRegistration, { ...body, paymentMethod: 'CASH' }), /Explicit confirmation/);
        const cash = await invoke(createManualRegistration, { ...body, paymentMethod: 'CASH', offlineConfirmed: true });
        assert.equal(orders.get(online.cashfree.orderId).order_status, 'TERMINATED');
        assert.equal(cash.registration.payment.confirmationType, 'MANUAL');
        assert.equal(cash.registration.payment.manualConfirmation.adminId, 'payment-admin');
        await assert.rejects(invoke(createManualRegistration, { ...body, paymentMethod: 'PENDING' }), { statusCode: 400 });
      });

      await t.test('same athlete and phone can enter different divisions with the same email', async () => {
        const groups = await Promise.all(['Division A', 'Division B'].map((name) =>
          db.categoryGroup.create({ data: { categoryId: category.id, name } })));
        const entries = await Promise.all(groups.map((group) => invoke(createPublicRegistration, {
          ...input, groupId: group.id, email: 'synthetic@fixture.invalid',
        })));
        for (const entry of entries) setAttempts(entry, success('division-' + randomUUID()));
        const settled = await Promise.all(entries.map(verifyPublic));
        assert.ok(settled.every((entry) => entry.registration.paymentStatus === 'PAID'));
        assert.notEqual(settled[0].registration.registrationCode, settled[1].registration.registrationCode);
      });

      await t.test('closure blocks new checkout while delayed payment from an open order settles', async () => {
        const body = { ...input, participantName: 'Closure Athlete' };
        const checkout = await invoke(createPublicRegistration, body);
        await db.competition.update({ where: { id: competition.id }, data: { isRegistrationClosed: true } });
        await assert.rejects(invoke(createPublicRegistration, { ...body, participantName: 'Too Late' }), { statusCode: 400 });
        await assert.rejects(retry(checkout), { statusCode: 409 });
        setAttempts(checkout, success('before-close-' + randomUUID()));
        assert.equal((await verifyPublic(checkout)).registration.paymentStatus, 'PAID');
        await db.competition.update({ where: { id: competition.id }, data: { isRegistrationClosed: false } });
      });

      await t.test('dry run preserves rows, failed legacy order is retired, and historical success preserves identifiers', async () => {
        const makeLegacy = async (name, state, attempts, useHistory = false) => {
          const orderId = 'legacy-' + randomUUID();
          const retired = 'retired-' + randomUUID();
          for (const id of (useHistory ? [orderId, retired] : [orderId])) {
            orders.set(id, { order_id: id, order_status: id === retired ? 'EXPIRED' : state,
              order_amount: 300, order_currency: 'INR', payments: id === orderId ? attempts : [] });
          }
          const legacyCode = 'REG-TEST-' + randomUUID();
          return db.registration.create({ data: {
            ...input, participantName: name, gymName: 'Other / Individual', registrationCode: legacyCode,
            paymentStatus: 'FAILED', payment: { create: { status: 'FAILED', amount: 300,
              cashfreeOrderId: useHistory ? retired : orderId,
              ...(useHistory && { previousOrders: { create: { orderId } } }),
            } },
          }, include: { payment: true } });
        };
        const failed = await makeLegacy('Legacy Bilal', 'ACTIVE', [failure]);
        // Older reconciliation marked an unsuccessful attempt as checked by
        // setting verifiedAt. That timestamp alone is not payment evidence.
        await db.payment.update({ where: { id: failed.payment.id }, data: { verifiedAt: new Date() } });
        assert.equal(await migrateLegacyCheckout(db, failed.id), 'MOVE');
        assert.ok(await db.registration.findUnique({ where: { id: failed.id } }));
        assert.equal(await migrateLegacyCheckout(db, failed.id, { apply: true }), 'REMOVED');
        assert.equal(await migrateLegacyCheckout(db, failed.id, { apply: true }), 'ALREADY_HANDLED');
        assert.ok((await invoke(createPublicRegistration, { ...input, participantName: 'Legacy Bilal', age: 26 })).cashfree.paymentSessionId);

        const captured = await makeLegacy('Legacy Paid', 'PAID', [success('legacy-paid-' + randomUUID())], true);
        assert.equal(await migrateLegacyCheckout(db, captured.id), 'RECOVER');
        assert.equal(await migrateLegacyCheckout(db, captured.id, { apply: true }), 'RECOVERED');
        const paid = await db.registration.findUnique({ where: { id: captured.id }, include: { payment: true } });
        assert.equal(paid.registrationCode, captured.registrationCode);
        assert.equal(paid.payment.id, captured.payment.id);
        assert.equal(paid.registrationStatus, 'CONFIRMED');

        const processing = await makeLegacy('Legacy Processing', 'ACTIVE', [{ payment_status: 'PENDING' }]);
        assert.equal(await migrateLegacyCheckout(db, processing.id, { apply: true }), 'MOVED');
        assert.equal(await db.registration.findUnique({ where: { id: processing.id } }), null);
        const session = await db.checkoutSession.findUnique({ where: { id: processing.id } });
        orders.get(session.orderId).payments = [success('legacy-after-move-' + randomUUID())];
        await reconcilePayments();
        assert.equal((await db.registration.findUnique({ where: { id: processing.id } })).registrationCode, processing.registrationCode);
      });
    } finally {
      globalThis.fetch = originalFetch;
      await db.checkoutSession.deleteMany({ where: { competitionId: competition.id } });
      await db.registration.deleteMany({ where: { competitionId: competition.id } });
      await db.competition.delete({ where: { id: competition.id } });
      await db.$disconnect();
    }
  });
