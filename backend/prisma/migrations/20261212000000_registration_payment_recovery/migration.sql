-- Forward-only: preserve all existing registrations and payment records.
ALTER TABLE "registrations" ALTER COLUMN "email" DROP NOT NULL;
CREATE TABLE "payment_orders" (
  "order_id" TEXT NOT NULL PRIMARY KEY,
  "payment_id" TEXT NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "payment_orders_payment_id_idx" ON "payment_orders"("payment_id");
CREATE INDEX "registrations_competition_id_mobile_number_idx" ON "registrations"("competition_id", "mobile_number");
