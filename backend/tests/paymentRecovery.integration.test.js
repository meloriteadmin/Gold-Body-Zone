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
    const { createManualRegistration, confirmOnSitePayment, verifyRegistrationPayment } = await import('../src/controllers/adminRegistrations.controller.js');
    const { reconcilePayments } = await import('../src/services/paymentReconciliation.service.js');
    const db = getPrismaClient();
    const orders = new Map();
    const originalFetch = globalThis.fetch;
    let postCount = 0;
    let losePostResponse = false;
    let loseRemoteOrder = false;
    let qrCount = 0;
    globalThis.fetch = async (url, options = {}) => {
      const path = new URL(url).pathname;
      if (options.method === 'POST' && path.endsWith('/orders')) {
        postCount++;
        const body = JSON.parse(options.body);
        assert.ok(!('customer_email' in body.customer_details), 'email-less checkout omits email');
        if (loseRemoteOrder) throw new Error('connection lost before getting an order response');
        orders.set(body.order_id, { order_id: body.order_id, order_status: 'ACTIVE',
          order_amount: body.order_amount, order_currency: 'INR', payment_session_id: `session-${body.order_id}`, payments: [] });
        if (losePostResponse) { losePostResponse = false; throw new Error('connection lost after creation'); }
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
        await assert.rejects(invoke(createManualRegistration, { ...input, paymentMethod: 'CASH', offlineConfirmed: true }), /awaiting verification/);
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
        setAttempts(first, failure);
        await verifyPublic(first);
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
      await t.test('strict matching and late success override failure across multiple attempts', async () => {
        const second = await invoke(createPublicRegistration, { ...input, mobileNumber: '9876543211', participantName: 'Second Athlete' });
        const order = orders.get(second.cashfree.orderId);
        setAttempts(second, failure);
        const failed = await verifyPublic(second);
        assert.equal(failed.registration.registrationStatus, 'PENDING');
        assert.equal(failed.registration.paymentStatus, 'FAILED');
        assert.equal(failed.retryAllowed, true);

        order.order_status = 'PAID';
        for (const [id, fields] of [
          ['wrong-amount', { payment_amount: 1 }], ['wrong-currency', { payment_currency: 'USD' }],
          ['wrong-order', { order_id: 'unrelated' }], ['missing-id', { cf_payment_id: null }],
          ['missing-amount', { payment_amount: undefined }],
        ]) {
          setAttempts(second, failure, success(id, fields));
          const waiting = await verifyPublic(second);
          assert.equal(waiting.registration.paymentStatus, 'PENDING');
          assert.equal(waiting.retryAllowed, false);
          assert.equal((await retry(second)).cashfree.paymentSessionId, null);
        }
        order.historyUnavailable = true;
        const unavailable = await verifyAdmin(second);
        assert.equal(unavailable.status, 'UNAVAILABLE');
        assert.equal(unavailable.storedStatus, 'PENDING');
        assert.equal(unavailable.retryAllowed, false);
        order.historyUnavailable = false;
        setAttempts(second, failure, { order_id: second.cashfree.orderId, payment_status: 'PENDING' });
        assert.equal((await verifyPublic(second)).registration.paymentStatus, 'PENDING');
        assert.equal((await retry(second)).cashfree.paymentSessionId, null);
        setAttempts(second, failure, success('recovery-second-payment'));
        await Promise.all([verifyPublic(second), verifyAdmin(second), reconcilePayments()]);
        const reg = await db.registration.findUnique({ where: { id: second.registration.id }, include: { payment: true } });
        assert.equal(reg.registrationStatus, 'CONFIRMED');
        assert.equal(reg.paymentStatus, 'PAID');
        assert.equal(reg.payment.cashfreePaymentId, 'recovery-second-payment');

        setAttempts(second, failure);
        order.order_status = 'ACTIVE';
        const checkedPaid = await verifyAdmin(second);
        assert.equal(checkedPaid.status, 'FAILED');
        assert.equal(checkedPaid.storedStatus, 'PAID');
        assert.equal(checkedPaid.isPaid, false);
        assert.ok(checkedPaid.verification.issues.includes('STORED_PAID_NOT_CONFIRMED_BY_CASHFREE'));
      });

      await t.test('reconciliation finds a late historical success and flags a second charge', async () => {
        const old = await invoke(createPublicRegistration, { ...input, mobileNumber: '9876543216', participantName: 'Historical Athlete' });
        orders.get(old.cashfree.orderId).order_status = 'EXPIRED';
        const replacement = await retry(old);
        assert.notEqual(old.cashfree.orderId, replacement.cashfree.orderId);
        setAttempts(old, { payment_status: 'PENDING' });
        assert.equal((await retry(old)).cashfree.paymentSessionId, null);
        setAttempts(old, success('older-verified-transaction'));
        await reconcilePayments();
        const historic = await verifyPublic(old);
        assert.equal(historic.registration.paymentStatus, 'PAID');
        assert.equal(historic.registration.payment.cashfreeOrderId, old.cashfree.orderId);
        setAttempts(replacement, success('duplicate-verified-transaction'));
        await reconcilePayments();
        const review = await verifyAdmin(old);
        assert.equal(review.registration.payment.cashfreePaymentId, 'older-verified-transaction');
        assert.ok(review.verification.issues.includes('MULTIPLE_SUCCESSFUL_TRANSACTIONS'));
        assert.equal(review.verification.transactions.length, 2);
        assert.equal((await retry(replacement)).cashfree.paymentSessionId, null);
      });

      await t.test('legacy Paid labels await evidence and remain visible to admins as stored status', async () => {
        const checkout = await invoke(createPublicRegistration, { ...input,
          mobileNumber: '9876543217', participantName: 'Unverified Legacy Athlete' });
        await db.registration.update({ where: { id: checkout.registration.id },
          data: { paymentStatus: 'PAID', registrationStatus: 'CONFIRMED',
            payment: { update: { status: 'PAID', cashfreePaymentId: 'legacy-success' } } } });
        const publicResult = await verifyPublic(checkout);
        assert.equal(publicResult.registration.paymentStatus, 'PENDING');
        const adminResult = await verifyAdmin(checkout);
        assert.equal(adminResult.storedStatus, 'PAID');
        assert.equal(adminResult.isPaid, false);
        assert.ok(adminResult.verification.issues.includes('STORED_PAID_NOT_CONFIRMED_BY_CASHFREE'));
        const previousPostCount = postCount;
        setAttempts(checkout, success('different-success'));
        assert.ok((await verifyAdmin(checkout)).verification.issues.includes('STORED_TRANSACTION_MISMATCH'));
        assert.equal((await retry(checkout)).cashfree.paymentSessionId, null);
        const before = await db.payment.findUnique({ where: { registrationId: checkout.registration.id } });
        assert.equal(before.cashfreePaymentId, 'legacy-success');
        assert.equal(before.cashfreeConfirmedAt, null);
        assert.equal(postCount, previousPostCount);

        setAttempts(checkout, success('legacy-success', { payment_time: '2026-12-10T12:00:00Z' }));
        assert.equal((await verifyAdmin(checkout)).isPaid, true);
        const after = await db.payment.findUnique({ where: { registrationId: checkout.registration.id } });
        assert.ok(after.cashfreeConfirmedAt);
        assert.equal(after.paidAt, null, 'initiation time does not establish when a payment completed');

        await db.registration.update({ where: { id: checkout.registration.id }, data: { registrationStatus: 'CANCELLED' } });
        const originalDetails = { ...input, mobileNumber: '9876543217', participantName: 'Unverified Legacy Athlete' };
        await assert.rejects(invoke(createPublicRegistration, originalDetails), { statusCode: 409 });
        await assert.rejects(invoke(createManualRegistration, { ...originalDetails, paymentMethod: 'UPI' }), { statusCode: 409 });
        assert.equal((await verifyPublic(checkout)).registration.registrationStatus, 'CANCELLED');
        assert.equal(postCount, previousPostCount);
      });

      await t.test('an uncertain public create reserves its order even when Cashfree cannot find it yet', async () => {
        const body = { ...input, participantName: 'Uncertain Create Athlete' };
        loseRemoteOrder = true;
        const pending = await invoke(createPublicRegistration, body);
        loseRemoteOrder = false;
        assert.ok(pending.cashfree.orderId);
        assert.equal(pending.cashfree.paymentSessionId, null);
        assert.equal(pending.cashfree.retryAllowed, true);
        await assert.rejects(invoke(createManualRegistration, { ...body, paymentMethod: 'CASH', offlineConfirmed: true }), /awaiting verification/);
        const [recovered, replay] = await Promise.all([retry(pending), retry(pending)]);
        assert.equal(recovered.cashfree.orderId, pending.cashfree.orderId);
        assert.equal(replay.cashfree.orderId, pending.cashfree.orderId);
        assert.ok(recovered.cashfree.paymentSessionId || replay.cashfree.paymentSessionId);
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
        await db.payment.update({ where: { id: previousPayment.id }, data: { cashfreePaymentId: 'old-failed-transaction' } });
        orders.get(pending.cashfree.orderId).order_status = 'EXPIRED';
        const manual = await invoke(createManualRegistration, { ...body, paymentMethod: 'CASH', offlineConfirmed: true });
        assert.equal(manual.registration.id, pending.registration.id);
        assert.equal(manual.registration.paymentStatus, 'PAID');
        const currentPayment = await db.payment.findUnique({ where: { registrationId: pending.registration.id } });
        assert.equal(currentPayment.id, previousPayment.id);
        assert.equal(currentPayment.cashfreePaymentId, null);
        assert.ok(await db.paymentOrder.findUnique({ where: { orderId: pending.cashfree.orderId } }));
        setAttempts(pending, failure);
        const offlineReceipt = await verifyPublic(pending);
        assert.equal(offlineReceipt.verified, false);
        assert.equal(offlineReceipt.registration.payment.confirmationType, 'MANUAL');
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
      await t.test('shared numbers work and the former public separate-entry request cannot bypass Paid', async () => {
        const other = await invoke(createPublicRegistration, { ...input, participantName: 'Shared Phone Athlete' });
        assert.notEqual(other.registration.id, first.registration.id);
        const newEntryId = 'da41c5dd-b1d2-47a8-a4cd-1f16f45b2f13';
        const makeRepeat = () => invoke(createPublicRegistration, { ...input, newEntryId });
        const [repeat, replay] = await Promise.all([makeRepeat(), makeRepeat()]);
        assert.equal(repeat.registration.id, first.registration.id);
        assert.equal(repeat.registration.id, replay.registration.id);
        assert.equal(repeat.cashfree.orderId, replay.cashfree.orderId);
        assert.equal(repeat.cashfree.paymentSessionId, null);
        await assert.rejects(invoke(createPublicRegistration, { ...input, newEntryId, district: 'Changed District' }), { statusCode: 409 });
        const resumed = await invoke(createPublicRegistration, { ...input, district: 'Changed District', statusToken: repeat.statusToken });
        assert.equal(resumed.registration.id, repeat.registration.id);
        const manual = await invoke(createManualRegistration, { ...input, separateEntry: true, paymentMethod: 'CASH', offlineConfirmed: true });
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
      await t.test('onsite confirmation is explicit, audited and cannot mark an online order Paid', async () => {
        const body = { ...input, mobileNumber: '9876543219', participantName: 'Onsite Athlete' };
        const pending = await invoke(createManualRegistration, { ...body, paymentMethod: 'PENDING' });
        await assert.rejects(invoke(confirmOnSitePayment, { offlineConfirmed: 'true' }, { id: pending.registration.id }), /Explicit confirmation/);
        const confirmed = await invoke(confirmOnSitePayment, { offlineConfirmed: true, note: 'Cash receipt 001' }, { id: pending.registration.id });
        assert.equal(confirmed.registration.payment.confirmationType, 'MANUAL');
        assert.equal(confirmed.registration.payment.manualConfirmation.adminId, 'payment-admin');
        assert.equal(confirmed.registration.payment.manualConfirmation.reference, 'Cash receipt 001');
        const noOnline = await verifyAdmin(pending);
        assert.equal(noOnline.storedStatus, 'PAID');
        assert.equal(noOnline.status, 'NO_CASHFREE_ORDER');
        await assert.rejects(invoke(confirmOnSitePayment, { offlineConfirmed: true }, { id: first.registration.id }), /Cashfree order/);
      });
      await t.test('manual online checkout retries against the reserved order and blocks processing attempts', async () => {
        const body = { ...input, mobileNumber: '9876543220', participantName: 'Admin Online Athlete',
          paymentMethod: 'UPI', separateEntry: true, checkoutOnly: true,
          paymentRequestId: 'c1515a7a-f770-462a-8a21-4b7d693b7620' };
        const checkout = await invoke(createManualRegistration, body);
        const replay = await invoke(createManualRegistration, body);
        assert.equal(checkout.registration.id, replay.registration.id);
        assert.equal(checkout.cashfree.orderId, replay.cashfree.orderId);
        setAttempts(checkout, { payment_status: 'PENDING' });
        await assert.rejects(invoke(createManualRegistration, body), /awaiting verification/);
        await assert.rejects(invoke(createManualRegistration, { ...body,
          paymentMethod: 'CASH', offlineConfirmed: true, resumeRegistrationId: checkout.registration.id }),
        /awaiting verification/);
        assert.equal(await db.registration.count({ where: { competitionId: competition.id, mobileNumber: body.mobileNumber } }), 1);
      });
      await t.test('staff QR uses the Cashfree order and replays without issuing another QR', async () => {
        const body = { ...input, mobileNumber: '9876543221', participantName: 'QR Athlete', paymentMethod: 'UPI' };
        const before = qrCount;
        const checkout = await invoke(createManualRegistration, body);
        assert.equal(checkout.upiQr.orderId, checkout.cashfree.orderId);
        assert.equal(checkout.upiQr.cfPaymentId, 'test-qr');
        assert.match(checkout.upiQr.qrDataUrl, /^data:image\/png;base64,/);
        const replay = await invoke(createManualRegistration, body);
        assert.equal(replay.cashfree.orderId, checkout.cashfree.orderId);
        assert.equal(qrCount, before + 1);
        setAttempts(checkout, success('qr-cashfree-success', { payment_completion_time: '2026-12-14T09:00:00Z' }));
        const settled = await verifyAdmin(checkout);
        assert.equal(settled.registration.payment.paidAt, '2026-12-14T09:00:00.000Z');
        assert.equal(settled.registration.payment.cashfreePaymentId, 'qr-cashfree-success');
      });
    } finally {
      globalThis.fetch = originalFetch;
      await db.registration.deleteMany({ where: { competitionId: competition.id } });
      await db.competitionCategory.deleteMany({ where: { competitionId: competition.id } });
      await db.competition.delete({ where: { id: competition.id } });
      await db.$disconnect();
    }
  });
