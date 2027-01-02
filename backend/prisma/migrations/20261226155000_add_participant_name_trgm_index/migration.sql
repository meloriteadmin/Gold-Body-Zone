-- Enable pg_trgm extension for typo-tolerant participant name search.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN trigram index on lowercase participant_name for fast case-insensitive similarity searches.
CREATE INDEX IF NOT EXISTS "registrations_participant_name_trgm_idx"
  ON "registrations" USING gin (lower("participant_name") gin_trgm_ops);
