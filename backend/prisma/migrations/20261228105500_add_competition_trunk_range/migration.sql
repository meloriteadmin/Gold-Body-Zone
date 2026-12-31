-- Additive migration: add optional competition-level trunk number range columns.
-- Existing competitions, categories, registrations, and assigned trunk numbers are untouched.
ALTER TABLE "competitions"
  ADD COLUMN IF NOT EXISTS "trunk_start" INTEGER,
  ADD COLUMN IF NOT EXISTS "trunk_end" INTEGER;
