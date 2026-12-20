CREATE TABLE "app_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"secrets" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "cctv_session" (
	"id" integer PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"camera_id" text
);
