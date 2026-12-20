CREATE TABLE "daily_customer_counts" (
	"date" date PRIMARY KEY NOT NULL,
	"entries" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_customer_counts_nonnegative" CHECK ("daily_customer_counts"."entries" >= 0)
);
