ALTER TABLE "competitions"
ADD COLUMN "published_before_completion" BOOLEAN,
ADD COLUMN "registration_closed_before_completion" BOOLEAN,
ADD COLUMN "registration_closed_at_before_completion" TIMESTAMP(3);
