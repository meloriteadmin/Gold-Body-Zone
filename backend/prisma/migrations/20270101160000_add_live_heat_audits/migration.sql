-- Additive migration: add live_heat_audits table for OPEN/CLOSE/REOPEN/SKIP_ELIMINATION audit trail
CREATE TABLE "live_heat_audits" (
    "id" TEXT NOT NULL,
    "heat_id" TEXT,
    "competition_id" TEXT NOT NULL,
    "category_id" TEXT,
    "admin_id" TEXT,
    "admin_email" TEXT,
    "action" TEXT NOT NULL,
    "old_values" JSONB NOT NULL,
    "new_values" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "live_heat_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "live_heat_audits_heat_id_idx" ON "live_heat_audits"("heat_id");
CREATE INDEX "live_heat_audits_competition_id_idx" ON "live_heat_audits"("competition_id");
CREATE INDEX "live_heat_audits_category_id_idx" ON "live_heat_audits"("category_id");
CREATE INDEX "live_heat_audits_created_at_idx" ON "live_heat_audits"("created_at");
