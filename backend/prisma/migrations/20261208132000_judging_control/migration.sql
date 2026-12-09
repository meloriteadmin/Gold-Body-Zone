ALTER TABLE "competition_categories"
  ADD COLUMN "trunk_start" INTEGER,
  ADD COLUMN "trunk_end" INTEGER,
  ADD CONSTRAINT "competition_categories_trunk_range_check"
    CHECK (("trunk_start" IS NULL AND "trunk_end" IS NULL)
      OR ("trunk_start" > 0 AND "trunk_end" >= "trunk_start" AND "trunk_end" <= 99999));

ALTER TABLE "live_competition_states"
  ADD COLUMN "category_placements" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "ranking_overrides" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "vote_overrides" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "decision_log" JSONB NOT NULL DEFAULT '[]';
