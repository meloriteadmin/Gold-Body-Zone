ALTER TABLE "payments"
  ADD COLUMN "cashfree_confirmed_at" TIMESTAMP(3),
  ADD COLUMN "cashfree_checked_at" TIMESTAMP(3),
  ADD COLUMN "cashfree_verification" JSONB,
  ADD COLUMN "manual_confirmation" JSONB;

CREATE INDEX "payments_cashfree_checked_at_idx" ON "payments"("cashfree_checked_at");
