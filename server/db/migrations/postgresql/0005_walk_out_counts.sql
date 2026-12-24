ALTER TABLE "counting_windows"
  ADD COLUMN IF NOT EXISTS "exit_count" integer,
  ADD COLUMN IF NOT EXISTS "exit_count_confidence" double precision,
  ADD COLUMN IF NOT EXISTS "exit_over_limit" boolean;
