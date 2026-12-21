export type CctvCameraStatus = "live" | "connecting" | "retrying" | "idle";
export type CctvOverallCameraStatus = CctvCameraStatus | "unconfigured";
export type CctvSessionState = "running" | "paused" | "stopped";
export type CountingAction = "start" | "pause" | "resume" | "stop";
export type CameraViewSide = "outside" | "inside" | "overhead";
export type VideoResolution = "low" | "medium";
export type VideoProcessingMode = "static" | "agentic" | "auto";
export type CountingWindowStatus = "scoring" | "scored" | "skipped" | "dropped" | "error";

export interface DoorwayBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DoorwayArrow {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface DoorwayGeometry {
  box: DoorwayBox;
  arrow: DoorwayArrow;
}

export interface CountingConfigSummary {
  storeTimezone: string;
  clipDurationSec: number;
  clipOverlapSec: number;
  clipFps: number;
  videoResolution: VideoResolution;
  videoProcessing: VideoProcessingMode;
  minEntryConfidence: number;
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
  overLimit: boolean | null;
  overLimitConfidence: number | null;
  probabilities: Record<string, number> | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface CountingWindowsPage {
  items: CountingWindowRecord[];
  total: number;
  hasMore: boolean;
}

export interface PeopleCountResult {
  count: number | null;
  overLimit: boolean;
  rangeConfidence: number | null;
  countConfidence: number | null;
  overLimitConfidence: number;
}

export interface CctvCameraSummary {
  id: string;
  label: string;
  status: CctvCameraStatus;
  enabledForCounting: boolean;
  viewSide: CameraViewSide;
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
  countError: boolean;
}

export interface DailyCustomerEntry {
  date: string;
  entries: number;
  updatedAt: string;
}

export interface ImageAnalysisEntry {
  id: string;
  fileName: string;
  mimeType: string;
  bytes: number;
  result: PeopleCountResult | null;
  errorMessage?: string;
  safetyDetails?: { code: string; message: string };
  analyzedAt: string;
}
