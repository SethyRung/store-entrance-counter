CREATE TABLE "order_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"store_date" date NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"orders" integer NOT NULL,
	"people" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "order_checks_store_date_window_start_idx" ON "order_checks" USING btree ("store_date","window_start");