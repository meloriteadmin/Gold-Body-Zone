-- AlterTable
ALTER TABLE "judges" ADD COLUMN "access_token" TEXT;

-- CreateTable
CREATE TABLE "judge_assignment_audits" (
    "id" TEXT NOT NULL,
    "judge_id" TEXT NOT NULL,
    "admin_id" TEXT,
    "admin_email" TEXT,
    "action" TEXT NOT NULL,
    "old_values" JSONB NOT NULL,
    "new_values" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "judge_assignment_audits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "judge_assignment_audits_judge_id_idx" ON "judge_assignment_audits"("judge_id");

-- CreateIndex
CREATE INDEX "judge_assignment_audits_created_at_idx" ON "judge_assignment_audits"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "judges_access_token_key" ON "judges"("access_token");
