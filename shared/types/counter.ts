export type CctvCameraStatus = "live" | "connecting" | "retrying" | "idle";
export type CctvOverallCameraStatus = CctvCameraStatus | "unconfigured";
export type CctvSessionState = "running" | "paused" | "stopped";
export type CountMode = "mock" | "live";
export type CountingAction = "start" | "pause" | "resume" | "stop";

export interface PeopleCountResult {
  count: number | null;
  overLimit: boolean;
  rangeConfidence: number | null;
  countConfidence: number | null;
  overLimitConfidence: number;
}

export interface CctvLatestCount extends PeopleCountResult {
  capturedAt: string;
}

export interface CctvCameraSummary {
  id: string;
  label: string;
  status: CctvCameraStatus;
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
  cameraId: string | null;
  cameras: CctvCameraSummary[];
  countMode: CountMode;
  countConfigured: boolean;
  latest: CctvLatestCount | null;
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
  mode: CountMode | null;
  result: PeopleCountResult | null;
  errorMessage?: string;
  safetyDetails?: { code: string; message: string };
  analyzedAt: string;
}
