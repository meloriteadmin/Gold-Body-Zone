# Cashfree payment verification release

## Scope and release reference

The implementation was tested locally against the `codex/registration-payment-recovery` branch. The requested production commit `ed9f2b4` was unavailable in the local Git object store and the configured origin could not resolve it. The last visible `origin/main` was `d5acaee`. Obtain the full production SHA or a Git bundle and compare its payment code and Prisma migration history before releasing this branch. This report does not establish which code is running in production.

The supplied production audit reported 213 linked Cashfree orders, including 173 Paid, 13 Pending and 27 Failed, with zero discrepancies and zero manual confirmations. The 14 suspected duplicate unpaid registrations remain a separate review item. This work made no production database changes and performed no deduplication or cleanup.

## Payment behavior

| Status | Rule |
| --- | --- |
| Paid online | Cashfree's authenticated transactions API reports SUCCESS for the linked order and a valid transaction ID. The transaction amount and currency match the stored fee. An explicitly uncaptured transaction is insufficient. |
| Pending | The payment has not been attempted, is processing, has incomplete or conflicting evidence, or Cashfree cannot be reached. |
| Failed | Cashfree lists unsuccessful attempts and there is no successful, processing or unresolved transaction across the checked orders. An expired order alone is insufficient. |
| Refunded | The existing verified refund ledger confirms that the full original amount has been refunded. Partial refunds preserve Paid. |
| Paid offline | An authorized staff member explicitly confirms receipt. The payment records the administrator, method, time and any reference supplied. |

Cashfree's order status and browser checkout result cannot independently confirm a payment. Signed payment webhooks trigger the same server-side lookup used for customer and admin status checks. Refund webhooks continue to use the existing refund ledger. [Cashfree transaction history API](https://www.cashfree.com/docs/api-reference/payments/latest/payments/get-payments-for-an-order)

- The 60-second sweep revisits linked current and historical orders, including Paid orders where a second successful transaction can appear later. It processes up to 50 payment records per run, honors Cashfree's rate-limit response and applies state changes under database locks. The cadence is the sweep interval. An individual payment may take more than a minute to be revisited.
- Retry reuses the registration and its active Cashfree order where possible. A replacement order is allowed only after earlier linked orders have been checked, have no unresolved attempts and have ended. An uncertain order creation reuses its reserved order and idempotency key. Verified Paid stays Paid if a later check only sees a failure.
- The payment detail view shows the stored status, latest Cashfree result, order and transaction IDs, amount, evidence source and check times. The Payments list links to discrepancies. A verified second transaction is held for review and never triggers an automatic refund. An offline confirmation cannot override a linked Cashfree order.
- A historical Paid label lacking the new transaction evidence remains visible to staff as the stored result and appears as Pending in customer checkout until Cashfree confirms it. Current and historical orders can be verified individually through the original checkout link, and a matching registration can recover payment after a refresh or interrupted checkout. The frontend checks that verification responses match the requested order and registration before using or caching them.
- Reconciliation uses order references already linked to a registration. It cannot assign an unlinked gateway charge to a customer. Duplicate registrations and any separate orders already opened outside the retry flow require review by registration code and Cashfree order ID.

## Changed files

| Area | Files |
| --- | --- |
| Prisma | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261214000000_cashfree_payment_verification/migration.sql` |
| Cashfree services | `backend/src/services/cashfree.service.js`, `backend/src/services/paymentSettlement.service.js`, `backend/src/services/paymentReconciliation.service.js` |
| Payment endpoints and serialization | `backend/src/controllers/public.controller.js`, `backend/src/controllers/adminRegistrations.controller.js`, `backend/src/controllers/webhook.controller.js`, `backend/src/utils/serializers.js` |
| Customer checkout | `frontend/src/components/public/PublicRegistrationModal.jsx`, `frontend/src/pages/CompetitionDetailsPage.jsx`, `frontend/src/utils/cashfreeCheckout.js`, `frontend/src/utils/participantSession.js`, `frontend/src/utils/paymentReturn.js` |
| Admin payments | `frontend/src/components/admin/ManualRegistrationModal.jsx`, `frontend/src/components/admin/ParticipantEditModal.jsx`, `frontend/src/components/admin/RegistrationDetailModal.jsx`, `frontend/src/components/admin/PaymentVerificationDetails.jsx`, `frontend/src/pages/AdminCompetitionDetailPage.jsx`, `frontend/src/lib/apiClient.js` |
| Tests | `backend/tests/adminManualRegistration.test.js`, `backend/tests/cashfreeState.test.js`, `backend/tests/cashfreeWebhook.test.js`, `backend/tests/orderReservation.integration.test.js`, `backend/tests/participantIsolation.test.js`, `backend/tests/paymentRecovery.integration.test.js`, `backend/tests/paymentReturn.test.js` |
| Documentation | `docs/PAYMENT_VERIFICATION_RELEASE.md` |

The earlier removal of the separate-entry checkbox from public signup was captured in its own local commit, `9fb4cea`. It is separate from the verification changes above.

## Local validation

- Prisma Client generation and schema validation passed. All migrations applied on a disposable PostgreSQL database bound to loopback.
- The backend suite passed all 238 tests with PostgreSQL integration tests enabled. Cashfree was simulated. Coverage includes matched success, late success, all-attempt failure, abandoned checkout, preserved historical orders, simultaneous retries, duplicate successes, invalid order and transaction evidence, wrong amount or currency, invalid webhook signatures, timeouts, API unavailability and rate limits, manual confirmation, checking already-paid entries, and full and partial refunds.
- The frontend production build passed. Local Chrome smoke tests with a mock API rendered a correct Paid return and a Failed return, and discarded a Paid response for a different order. Live Cashfree end-to-end testing remains a release check.

## Migration and deployment

1. Obtain the exact deployed source and artifact versions and compare them with this branch. Verify the deployed database's migration history on a restored backup. Confirm that `20261212000000_registration_payment_recovery` and its order-history table are present, or rehearse applying that prerequisite in migration order. Resolve any history drift before release.
2. Keep the production configuration and signed webhook endpoint intact. Back up the database and verify restoration. Stage the same build and migrations using an isolated database and test gateway or a controlled simulator. Exercise customer checkout, returning from Cashfree, staff verification and refunds.
3. During a checkout maintenance window, apply `20261214000000_cashfree_payment_verification` with the normal Prisma deploy process before starting the new backend. It adds four nullable evidence, check and audit columns to `payments` and an index on the last check. There is no data backfill, merge or deletion in the migration. Start the new backend before serving the matching frontend.
4. Check the webhook route, sweep logs and rate limits. Compare the Payment Details view against representative Cashfree orders, including previous Paid, Pending and Failed cases. Let the sweep establish transaction evidence for preexisting online Paid entries and investigate discrepancies before reopening checkout. Review suspected duplicate registrations separately.

## Rollback

- Pause new checkout and manual collection if verification or retry behavior regresses. Record the rollback window and preserve any payment, refund, and order references created during it.
- Restore the previously verified backend and frontend artifacts together. Leave the additive schema and all new evidence intact. Restoring a pre-release database backup over active payment data would discard payments and refunds recorded during the release.
- Validate incoming webhooks and reconcile orders that were active during the change with the Cashfree ledger before reopening checkout. Older code may accept order-level Paid. Use a transaction-verifying build before reopening online checkout.
