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
