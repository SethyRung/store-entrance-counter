import { sql } from "drizzle-orm";
import { check, date, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const cctvSession = pgTable("cctv_session", {
  id: integer().primaryKey(),
  state: text({ enum: ["stopped", "running", "paused"] }).notNull(),
  cameraId: text("camera_id"),
});

export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey(),
  value: jsonb("value").notNull(),
  secrets: jsonb("secrets").$type<Record<string, string>>().notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  updatedBy: text("updated_by"),
});

export const dailyCustomerCounts = pgTable(
  "daily_customer_counts",
  {
    date: date({ mode: "string" }).primaryKey(),
    entries: integer().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check("daily_customer_counts_nonnegative", sql`${table.entries} >= 0`)],
);
