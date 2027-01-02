-- Additive migration: add heat_type column to live_heats ('MAIN' | 'TIEBREAK' | 'COMPARISON')
ALTER TABLE "live_heats" ADD COLUMN "heat_type" TEXT NOT NULL DEFAULT 'MAIN';

-- Backfill existing tie-break heats that have a parent heat
UPDATE "live_heats"
SET "heat_type" = 'TIEBREAK'
WHERE "is_tiebreak" = true AND "parent_heat_id" IS NOT NULL;
