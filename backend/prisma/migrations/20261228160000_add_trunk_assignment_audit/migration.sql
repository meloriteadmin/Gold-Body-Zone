-- Additive migration: audit log for trunk number, category, and competition edits.
-- Does not modify or delete any existing tables or records.
CREATE TABLE IF NOT EXISTS "trunk_assignment_audits" (
  "id" TEXT NOT NULL,
  "registration_id" TEXT NOT NULL,
  "competition_id" TEXT NOT NULL,
  "admin_id" TEXT,
  "admin_email" TEXT,
  "action" TEXT NOT NULL,
  "old_values" JSONB NOT NULL,
  "new_values" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trunk_assignment_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "trunk_assignment_audits_registration_id_idx"
  ON "trunk_assignment_audits"("registration_id");
CREATE INDEX IF NOT EXISTS "trunk_assignment_audits_competition_id_idx"
  ON "trunk_assignment_audits"("competition_id");
CREATE INDEX IF NOT EXISTS "trunk_assignment_audits_created_at_idx"
  ON "trunk_assignment_audits"("created_at");
