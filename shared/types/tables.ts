import type { FrameArea } from "#shared/types/frame-shape";

export type TableZoneKind = "table" | "queue";

/** An area on one camera's frame that Table Diary watches. */
export interface TableZone {
  id: string;
  name: string;
  kind: TableZoneKind;
  area: FrameArea;
}

export interface TableDiaryConfig {
  checkIntervalSec: number;
}

export type TableState = "occupied" | "needs_cleaning" | "clean";

/** Null values mean the model gave no usable answer. */
export type ZoneReading =
  | { kind: "table"; zoneId: string; state: TableState | null; people: number | null }
  | { kind: "queue"; zoneId: string; people: number | null };

export interface TableCheck {
  /** Epoch milliseconds. */
  checkedAt: number;
  readings: ZoneReading[];
}

export interface TableZoneStatus extends TableZone {
  cameraId: string;
  /** Null for the queue, and for a table without a recent confirmed reading. */
  state: TableState | null;
  /** When the state began, or when it was first seen if `sinceExact` is false. */
  since: number | null;
  sinceExact: boolean;
  people: number | null;
}

export interface TableDiaryStats {
  cleanedCount: number;
  averageCleanMs: number | null;
  longestCleanMs: number | null;
  dirtyWhileQueuedMs: number;
}

export interface TableDiaryStatus {
  zones: TableZoneStatus[];
  lastCheckAt: number | null;
  error: string | null;
  stats: TableDiaryStats;
}
