import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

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
