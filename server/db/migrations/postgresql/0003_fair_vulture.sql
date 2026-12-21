CREATE TABLE IF NOT EXISTS "counting_windows" (
	"id" text PRIMARY KEY NOT NULL,
	"store_date" date NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"overlap_sec" double precision NOT NULL,
	"camera_ids" jsonb NOT NULL,
	"status" text NOT NULL,
	"has_entry" boolean,
	"has_entry_confidence" double precision,
	"entry_count" integer,
	"entry_count_confidence" double precision,
	"over_limit" boolean,
	"over_limit_confidence" double precision,
	"probabilities" jsonb,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "counting_windows" DROP COLUMN IF EXISTS "exit_count";
--> statement-breakpoint
ALTER TABLE "counting_windows" DROP COLUMN IF EXISTS "exit_count_confidence";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "counting_windows_store_date_window_start_idx" ON "counting_windows" USING btree ("store_date","window_start");
