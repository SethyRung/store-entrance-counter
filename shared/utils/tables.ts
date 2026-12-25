import { z } from "zod";
import type { TableDiaryConfig, TableZone } from "#shared/types/tables";
import { frameAreaSchema } from "#shared/utils/frame-shape";

export const MAX_TABLE_ZONES_PER_CAMERA = 20;
export const MIN_TABLE_CHECK_INTERVAL_SEC = 15;
export const MAX_TABLE_CHECK_INTERVAL_SEC = 120;

export const DEFAULT_TABLE_DIARY_CONFIG: TableDiaryConfig = { checkIntervalSec: 30 };

export const tableDiaryConfigSchema = z.strictObject({
  checkIntervalSec: z
    .number()
    .int("Check interval must be a whole number.")
    .min(MIN_TABLE_CHECK_INTERVAL_SEC)
    .max(MAX_TABLE_CHECK_INTERVAL_SEC),
});

export const tableZoneSchema = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "Invalid zone ID."),
  name: z.string().trim().min(1, "Enter a zone name.").max(40, "Use 40 characters or fewer."),
  kind: z.enum(["table", "queue"]),
  area: frameAreaSchema,
});

export const tableZonesSchema = z
  .array(tableZoneSchema)
  .max(MAX_TABLE_ZONES_PER_CAMERA, `Use at most ${MAX_TABLE_ZONES_PER_CAMERA} zones per camera.`);

/** Names that differ only in case or outer spaces count as the same. */
export function normalizeZoneName(name: string) {
  return name.trim().toLowerCase();
}

export function hasDuplicateZoneName(zones: readonly Pick<TableZone, "name">[]): boolean {
  return new Set(zones.map((zone) => normalizeZoneName(zone.name))).size !== zones.length;
}

export function findTableZoneConflict(zones: readonly TableZone[]): string | null {
  if (new Set(zones.map((zone) => zone.id)).size !== zones.length) return "Duplicate zone ID.";
  if (zones.filter((zone) => zone.kind === "queue").length > 1) {
    return "Mark only one queue area for the store.";
  }
  // Gemini tells zones apart by name.
  if (hasDuplicateZoneName(zones)) return "Give each table a different name.";
  return null;
}

/** The highest count the model can report, meaning "this many or more". */
export const MAX_ZONE_PEOPLE = 20;
