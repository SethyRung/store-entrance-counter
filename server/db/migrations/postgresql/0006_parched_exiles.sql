CREATE TABLE "table_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"store_date" date NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"readings" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "table_checks_store_date_checked_at_idx" ON "table_checks" USING btree ("store_date","checked_at");