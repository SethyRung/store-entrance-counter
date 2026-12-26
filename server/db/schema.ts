import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import type { CountingWindowCorrection } from "#shared/types/counter";
import type { ZoneReading } from "#shared/types/tables";

export const cctvSession = pgTable("cctv_session", {
  id: integer().primaryKey(),
  state: text({ enum: ["stopped", "running"] }).notNull(),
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

export const countingWindows = pgTable(
  "counting_windows",
  {
    id: text("id").primaryKey(),
    storeDate: date("store_date", { mode: "string" }).notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
    overlapSec: doublePrecision("overlap_sec").notNull(),
    cameraIds: jsonb("camera_ids").$type<string[]>().notNull(),
    status: text("status", {
      enum: ["scoring", "scored", "skipped", "dropped", "error"],
    }).notNull(),
    hasEntry: boolean("has_entry"),
    hasEntryConfidence: doublePrecision("has_entry_confidence"),
    entryCount: integer("entry_count"),
    entryCountConfidence: doublePrecision("entry_count_confidence"),
    exitCount: integer("exit_count"),
    exitCountConfidence: doublePrecision("exit_count_confidence"),
    exitOverLimit: boolean("exit_over_limit"),
    overLimit: boolean("over_limit"),
    overLimitConfidence: doublePrecision("over_limit_confidence"),
    probabilities: jsonb("probabilities").$type<Record<string, number> | null>(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    correction: jsonb().$type<CountingWindowCorrection>(),
  },
  (table) => [
    index("counting_windows_store_date_window_start_idx").on(table.storeDate, table.windowStart),
  ],
);

export const tableChecks = pgTable(
  "table_checks",
  {
    id: text("id").primaryKey(),
    storeDate: date("store_date", { mode: "string" }).notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    readings: jsonb("readings").$type<ZoneReading[]>().notNull(),
  },
  (table) => [index("table_checks_store_date_checked_at_idx").on(table.storeDate, table.checkedAt)],
);

/** Orders seen at the counter, one row per checked clip. */
export const orderChecks = pgTable(
  "order_checks",
  {
    id: text("id").primaryKey(),
    storeDate: date("store_date", { mode: "string" }).notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
    orders: integer("orders").notNull(),
    people: integer("people").notNull(),
  },
  (table) => [
    index("order_checks_store_date_window_start_idx").on(table.storeDate, table.windowStart),
  ],
);
