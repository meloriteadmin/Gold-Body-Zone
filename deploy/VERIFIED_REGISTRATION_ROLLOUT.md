# Verified registration rollout

The checkout lifecycle is based on the remote release `origin/release/payment-hardening-20261214` at `973befe40e9612dff92554a592df096c7fef4112`. Confirm the live VPS checkout SHA, running backend/frontend images, and applied migration history independently before scheduling a cutover. The expected base schema includes `20261212000000_registration_payment_recovery` and `20261214000000_cashfree_payment_verification`.

## Data and behavior

- `20261215000000_verified_registration_checkout` adds `checkout_sessions` and an index that enforces one paid registration claim for new registrations. The claim combines competition, category, division, normalized name, and normalized mobile number. Shared mobile numbers and separate divisions are supported. Email remains searchable contact information and can be shared across divisions.
- The migration leaves existing registration and payment rows in place. It adds a nullable claim to the existing registration table and replaces the unique email index with a regular index. Historical paid registrations remain subject to the application duplicate check.
- The temporary row owns the Cashfree order before the create-order request. A stable order ID, idempotency key, and request body support recovery after a timeout. Verified success creates the participant and the payment in the same transaction. Checkout expiry is 30 minutes. The reconciliation worker releases a reservation after Cashfree verifies a definitive unpaid outcome and a terminal order.
- Terminal unsuccessful attempts create no paid participant. A missing order after an ambiguous create, inconsistent gateway evidence, or an order with unresolved attempts remains reserved. Review these cases with Cashfree before releasing capacity or collecting payment offline.
- Paid athlete totals, category counts and exports use verified payments. Normal payment lists default to successful payments and provide access to refunded payments. Collection subtracts successful partial refunds. Attendance verification remains a check-in step.

## Approved cutover

1. Record the live SHA and image identifiers. Compare the live `_prisma_migrations` entries and table definitions with the base release. Stop if the live code or schema differs until the difference is understood.
2. Pause public checkout creation and retries and staff payment collection during the cutover. Keep the Cashfree webhook and payment verification available. Take a PostgreSQL custom-format backup to a protected location and restore it into a separate isolated database. Compare counts and representative registration codes, payment and refund references, trunk numbers, and results. Keep the verified dump and prior images available.
3. Build the candidate backend and frontend. Run the migration using the candidate backend against the verified live database only after deployment approval:

   ```sh
   docker compose run --rm backend npx prisma migrate deploy --config prisma7.config.ts
   ```

4. Start both candidate services and confirm the health endpoint and Cashfree webhook routing. Keep payment creation paused and run the read-only reconciliation report:

   ```sh
   docker compose exec -T backend npm run payments:migrate-legacy
   ```

5. Review the report. With explicit cleanup approval, run:

   ```sh
   docker compose exec -T backend npm run payments:migrate-legacy -- --apply
   ```

   The apply run checks all current and historical order IDs. It promotes verified successes using the original identifiers. It moves unresolved orders into temporary checkouts and rechecks any active orders after attempting safe termination. It deletes only unreferenced unpaid records with no payment order or a definitive unpaid result for every known order. Paid and refunded records, protected judging records, and ambiguous collisions remain available for review. Run it again after resolving exceptions. A rate-limited report provides a cursor for resuming after the cooldown. Rerun from the beginning to review any earlier errors.

6. Compare the registrations, payment and refund views, collection, exports, and judging roster against the report. Check `REG-202612-C4E95A` and its Cashfree order. If Cashfree confirms the original drop and terminal order with no later success, the cleanup removes the old unpaid entry and Bilal can submit the correct age. If the six original unpaid entries yield no additional success and the 28 existing payments verify, the expected competition figures are 28 registrations, 28 confirmed athletes, 28 successful payments, and ₹8,400 before any refunds.
7. Reopen registration creation and staff collection. Monitor checkout reconciliation and Cashfree delivery. Verify the hosted checkout and QR flow against Cashfree sandbox during staging.

## Rollback that keeps received payments

1. Pause the payment-start routes again. The affected routes are public `POST /api/public/registrations`, `POST /api/public/registrations/:id/retry-payment`, and admin `POST /api/admin/registrations/manual` and `POST /api/admin/registrations/:id/confirm-onsite-payment`. Leave verification and signed webhooks available. Take a fresh backup containing all activity since deployment.
2. Keep the candidate backend's webhook and reconciliation worker running until its temporary sessions have verified, settled, or been conclusively retired. Check `checkout_sessions` and compare it with Cashfree. Keep the candidate verifier available if a checkout is still processing, missing after a timeout, or disputed. The previous backend cannot reconcile these temporary rows.
3. After the sessions drain, redeploy the prior images against the **same** database with the forward migration applied. Confirm new paid registration codes, payment references, refunds, and judging records remain accessible. Leave the additional table, column, and indexes in place. Retaining the current database preserves payments received during the release. Use the pre-cutover backup only in an isolated restore for investigation or a reviewed point-in-time recovery.
