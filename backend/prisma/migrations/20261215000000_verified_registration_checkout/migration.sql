-- Email is optional contact metadata. It cannot own registrations across divisions.
DROP INDEX IF EXISTS "registrations_competition_id_email_key";
CREATE INDEX "registrations_competition_id_email_idx" ON "registrations"("competition_id", "email");

-- AlterTable
ALTER TABLE "registrations" ADD COLUMN     "checkout_claim" TEXT;

-- CreateTable
CREATE TABLE "checkout_sessions" (
    "id" TEXT NOT NULL,
    "claim" TEXT NOT NULL,
    "competition_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "group_id" TEXT,
    "order_id" TEXT NOT NULL,
    "prior_order_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "amount" DECIMAL(10,2),
    "details" JSONB NOT NULL,
    "admin_id" TEXT,
    "reserved" BOOLEAN NOT NULL DEFAULT true,
    "return_url" TEXT,
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkout_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checkout_sessions_claim_key" ON "checkout_sessions"("claim");

-- CreateIndex
CREATE UNIQUE INDEX "checkout_sessions_order_id_key" ON "checkout_sessions"("order_id");

-- CreateIndex
CREATE INDEX "checkout_sessions_competition_id_idx" ON "checkout_sessions"("competition_id");

-- CreateIndex
CREATE INDEX "checkout_sessions_checked_at_idx" ON "checkout_sessions"("checked_at");

-- CreateIndex
CREATE INDEX "checkout_sessions_prior_order_ids_idx" ON "checkout_sessions" USING GIN ("prior_order_ids");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_checkout_claim_key" ON "registrations"("checkout_claim") WHERE "payment_status" = 'PAID';

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_competition_id_fkey" FOREIGN KEY ("competition_id") REFERENCES "competitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "competition_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "category_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
