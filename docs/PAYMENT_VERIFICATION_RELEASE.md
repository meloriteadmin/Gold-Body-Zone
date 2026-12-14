# Cashfree payment verification release

This release merges production baseline `ed9f2b4` with payment hardening `bfa9b56`, which includes the public separate-registration checkbox removal in `9fb4cea`. The production email-free configuration remains in effect.

## Payment behavior

- Payment confirmation requires a successful transaction from Cashfree's authenticated order payments API. The order, transaction reference, amount and INR currency must match the entry. Cashfree order status, checkout redirects and signed payment notifications initiate or inform a check. The transaction response supplies the evidence. The application records when it verifies that evidence. It uses Cashfree's completion timestamp for the payment time when available and preserves a previously recorded payment time otherwise. [Cashfree order payments API](https://www.cashfree.com/docs/api-reference/payments/latest/payments/get-payments-for-an-order)
- The customer confirmation shows the registration ID, Paid status and Cashfree transaction reference. An older online Paid entry without new evidence stays Paid in the database and remains protected from collection. Customer checkout shows it as awaiting verification. Staff can review the recorded status alongside the latest gateway result.
- Replay reuses the current active order and its session when the linked orders have no unresolved attempts. A replacement requires ended orders and definitive unpaid results across the linked history. An ambiguous create retains its reserved order ID and idempotency key. A late success on a previous order settles against the original registration. Additional successes are flagged for review.
- Offline payment requires staff confirmation and records the administrator, method, reference and confirmation time. An abandoned online order must be terminated and verified before switching to offline payment. Staff Cashfree UPI QR creation uses the reserved order. A resumed order uses its hosted session and waits for any outstanding bank attempt.
- Signed refund events and refund reconciliation use the existing refund ledger. Partial refunds preserve Paid. Successful refunds totaling the original amount mark the payment Refunded and cancel the registration. New admin refund requests require verified Cashfree payment evidence. Existing refund retries retain their original request IDs.
- Each reconciliation run checks up to 50 records and stops starting new checks after about 55 seconds within each one-minute interval. The last-check time is persisted, so subsequent sweeps prioritize unchecked and least-recently checked entries. Cashfree rate limiting, API outages and a large backlog can extend the time before an individual payment is revisited.

## Local verification

The complete backend suite passed all 224 tests with isolated PostgreSQL and simulated Cashfree responses. A separate database-backed test confirmed that an offline payment, trunk assignment, check-in and judging start all used the same registration. Prisma Client generation, schema validation, all 24 migrations on a fresh database and an upgrade from the production baseline passed. The upgrade preserved a Paid registration, original payment timestamps, a historical order and a partial refund. Applying the migration a second time was a no-op.

The frontend production build passed. Eleven headless Chrome checks covered the detailed Paid confirmation, reload with a saved token, Failed, pending legacy Paid, Refunded, cancelled after payment, wrong order, wrong competition, gateway outage, missing authorization and the public form without the separate-entry checkbox.

## Migration and deployment

These are instructions for an authorized release operator. Local verification uses disposable PostgreSQL databases and simulated Cashfree responses.

1. Confirm the deployed source and artifacts against baseline `ed9f2b4`. Take a database backup and rehearse the upgrade on an isolated restore. From `backend`, run `npx prisma migrate status` against that restore. Verify that the order history prerequisite `20261212000000_registration_payment_recovery` is present or can be applied in recorded migration order. Investigate missing or diverged migrations before proceeding.
2. Keep checkout closed at the ingress across every frontend and direct API origin. Block both the `/api` routes and legacy routes without the `/api` prefix. The intake routes are `POST /public/registrations`, `POST /public/registrations/:id/retry-payment`, `POST /admin/registrations/manual`, and `POST /admin/registrations/:id/confirm-onsite-payment`. Pause staff collection and new refund requests. Keep signed webhooks and status verification reachable. Previously issued Cashfree sessions may still finish during the window. Include those orders in the reconciliation inventory.
3. From `backend`, use the existing direct PostgreSQL migration connection and run `npm run prisma:deploy`, followed by `npx prisma migrate status`. The new migration `20261214000000_cashfree_payment_verification` adds four nullable columns and the last-check index. It contains no data updates. Use the Prisma Client generated from the release schema.
4. Start the matched backend before serving the new frontend. Confirm health, the signed webhook route and reconciliation logs with checkout still closed. Rehearse the same artifacts in an isolated environment with simulated responses before production rollout. Run the historical verification procedure below before removing the checkout hold.

The baseline and release schema comparisons showed the same four pre-existing judging index-name differences in PostgreSQL. The payment migration introduced no new schema differences.

## Verify existing Paid entries

1. Record the start time and take a read-only snapshot of all stored Paid registrations and payments, including cancelled-but-Paid registrations, their current order and transaction references, amount and currency, and any historical orders. Keep the inventory access-controlled. One starting query is:

   ```sql
   SELECT r.id AS registration_id, r.registration_code, r.registration_status,
          r.payment_status, p.id AS payment_id, p.status AS ledger_status,
          p.cashfree_order_id, p.cashfree_payment_id, p.amount, p.currency,
          p.verification_source, p.cashfree_confirmed_at, p.cashfree_checked_at,
          ARRAY(SELECT po.order_id FROM payment_orders po
                WHERE po.payment_id = p.id ORDER BY po.created_at, po.order_id) AS historical_orders
   FROM registrations r
   LEFT JOIN payments p ON p.registration_id = r.id
   WHERE r.payment_status = 'PAID' OR p.status = 'PAID'
   ORDER BY r.id;
   ```

2. Use the authenticated **Check Online** action in Registration Details, or the same staff endpoint `POST /api/admin/registrations/:id/verify-payment`. Process the inventory sequentially in small batches. The backend fetches the linked orders and payment histories directly from Cashfree, writes evidence under a payment row lock and keeps the stored Paid status on timeout or mismatch. The background sweep can also make progress during the hold. These checks use the gateway's read APIs and do not create orders, QR attempts, debits or refunds.
3. For each online record, record the registration ID, current and historical order references, original transaction reference, returned transaction ID, verified amount and currency, check time and review outcome. Mark it complete only when the stored evidence matches the expected transaction, the authenticated check reports Paid, and all linked orders have been reviewed for discrepancies. A historical Paid row with a stored transaction ID requires that exact ID. Without a stored ID, a single unambiguous eligible success across the checked orders may establish evidence. If a different transaction succeeds, an order is missing, history is incomplete, two attempts succeeded, or any field disagrees, keep the entry protected and open a reconciliation item.
4. Checkpoint the inventory by registration ID after each completed record. Track outstanding, retryable and discrepancy records separately. On interruption, resume from the outstanding IDs and recheck retryable ones after the gateway recovers or after Cashfree's `Retry-After`. Inspect already persisted evidence and issue history before repeating completed work. For genuinely offline records, compare recorded manual source and available receipts under the organizer's normal procedure. Include Paid records without an identifiable payment in the exceptions list. Never populate evidence or dates from an order-level Paid flag, the registration date, the audit date or a browser receipt.
5. Repeat the inventory against any changed records and reconcile orders and refunds in flight during the window. Compare the totals and references with the merchant ledger. Investigate unresolved, unlinked and duplicate charges with the organizer and Cashfree before reopening checkout. Review the original order and transaction for a sample of previously Paid, Pending and Failed records, including at least one historical order where available. Remove the intake hold only after the evidence and discrepancy review is complete.

## Rollback

1. Reapply the checkout hold and pause staff collection and new refunds. Record the rollback window and retain the new payment, refund and order references.
2. Restore the previously verified backend and frontend artifacts together. Keep the additive schema, evidence, and live ledger. Confirm that the prior artifacts can read the upgraded schema on an isolated restore before the release window.
3. Reconcile every order and refund that could have changed during either window, including already-issued sessions. Keep intake closed if the rolled-back code accepts weaker evidence. Reopen with a transaction-verifying release after the reconciliation gate passes.

## Remaining risks

- Sandbox and production gateway availability, rate limits, hosted checkout behavior and merchant account settings can differ from a simulator. The operator's authenticated verification run and the maintenance hold are release gates.
- A previous bank attempt can report success after its order expires or after a replacement checkout has been issued. Retired references stay linked, verified Paid is preserved and verified additional charges are flagged. Duplicate and unlinked gateway payments require operator review.
- Identity recovery depends on the registration/division and recorded participant details or a valid original token. Entries with unrelated or materially changed details require organizer review. The app cannot infer ownership of an unlinked Cashfree charge.
