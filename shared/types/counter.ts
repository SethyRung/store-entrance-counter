import type { FrameArea, FrameArrow } from "#shared/types/frame-shape";
import type { TableDiaryStatus } from "#shared/types/tables";

export type CctvCameraStatus = "live" | "connecting" | "retrying" | "idle";
export type CctvOverallCameraStatus = CctvCameraStatus | "unconfigured";
export type CctvSessionState = "running" | "stopped";
export type CountingAction = "start" | "stop";
export type CameraViewSide = "outside" | "inside" | "overhead";
export type VideoResolution = "low" | "medium";
export type VideoProcessingMode = "static" | "agentic" | "auto";
export type CountingWindowStatus = "scoring" | "scored" | "skipped" | "dropped" | "error";
export type CountingWindowFilter = CountingWindowStatus | "needs-review";

/** The inward direction is marked by exactly one of `arrow` or `inArea`. */
export interface DoorwayGeometry extends FrameArea {
  arrow?: FrameArrow;
  inArea?: FrameArea;
}

export interface CountingConfigSummary {
  storeTimezone: string;
  storeCapacity: number | null;
  clipDurationSec: number;
  clipOverlapSec: number;
  clipFps: number;
  videoResolution: VideoResolution;
  videoProcessing: VideoProcessingMode;
  minEntryConfidence: number;
}

export interface CountingWindowCorrection {
  entries: number;
  exits?: number;
  reason: string;
  alreadyIncluded: boolean;
  reviewedAt: string;
  reviewedBy: string;
}

export interface CountingWindowRecord {
  id: string;
  storeDate: string;
  windowStart: string;
  windowEnd: string;
  overlapSec: number;
  cameraIds: string[];
  status: CountingWindowStatus;
  hasEntry: boolean | null;
  hasEntryConfidence: number | null;
  entryCount: number | null;
  entryCountConfidence: number | null;
  exitCount: number | null;
  exitCountConfidence: number | null;
  exitOverLimit: boolean | null;
  overLimit: boolean | null;
  overLimitConfidence: number | null;
  probabilities: Record<string, number> | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  correction: CountingWindowCorrection | null;
}

export interface CountingWindowsPage {
  items: CountingWindowRecord[];
  total: number;
  hasMore: boolean;
}

export interface CctvCameraSummary {
  id: string;
  label: string;
  status: CctvCameraStatus;
  viewSide: CameraViewSide;
  /** Has a doorway drawn, so it counts entrance traffic. */
  calibrated: boolean;
}

export interface CctvPreviewFrameEvent {
  cameraId: string;
  capturedAt: number;
  mimeType: "image/jpeg";
  data: string;
}

export interface CctvPreviewStatusEvent {
  cameraId: string;
  status: CctvCameraStatus;
}

export interface OrderStatus {
  /** A camera has a counter area drawn. */
  configured: boolean;
  today: { orders: number; people: number } | null;
  /** People who ordered but were missed at the door, already in `estimatedOccupancy`. */
  missedWalkIns: number;
  noRecentOrders: boolean;
  error: string | null;
}

export interface CctvStatus {
  state: CctvSessionState | null;
  camera: CctvOverallCameraStatus;
  cameras: CctvCameraSummary[];
  countConfigured: boolean;
  config: CountingConfigSummary;
  queue: {
    active: number;
    pending: number;
  };
  latestWindow: CountingWindowRecord | null;
  todayEntries: number | null;
  todayExits: number | null;
  estimatedOccupancy: number | null;
  countError: boolean;
  orders: OrderStatus;
  tables: TableDiaryStatus;
}

export interface DailyCustomerEntry {
  date: string;
  entries: number;
  updatedAt: string;
}
