export type LineOrientation = "horizontal" | "vertical";
export type InsideSide = "top" | "bottom" | "left" | "right";
export type EngineMode = "gemini" | "simulator";
export type ReviewStatus = "auto" | "pending" | "approved" | "adjusted";
export type AutomationRuleId =
  | "high_occupancy"
  | "entry_surge"
  | "camera_issue"
  | "low_confidence_review"
  | "auto_export_finish"
  | "auto_advance_queue";

export interface EntranceLineConfig {
  orientation: LineOrientation;
  position: number;
  spanStart: number;
  spanEnd: number;
  insideSide: InsideSide;
  burnOverlayOnFrames: boolean;
}

export interface CapturedFrame {
  timestampSec: number;
  dataBase64: string;
  mimeType: "image/jpeg";
}

export interface DemoGroundTruth {
  entries: number;
  exits: number;
  surgeDetected: boolean;
  cameraObstructed?: boolean;
}

export interface AnalyzeWindowRequest {
  frames: CapturedFrame[];
  windowStartSec: number;
  windowEndSec: number;
  entranceConfig: EntranceLineConfig;
  currentOccupancy: number;
  confidenceThreshold: number;
  reviewEnabled?: boolean;
  cameraIssueThreshold?: number | null;
}

export interface AnalyzeWindowResponse {
  entries: number;
  exits: number;
  entryConfidence: number;
  exitConfidence: number;
  entryProbabilities: Record<string, number>;
  exitProbabilities: Record<string, number>;
  doorwayActivityProb: number;
  crowdSurgeProb: number;
  cameraIssueProb: number;
  needsReview: boolean;
  reviewReasons: string[];
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
  simulated?: boolean;
}

export interface CrossingEvent {
  id: string;
  videoId?: string;
  videoName: string;
  windowStartSec: number;
  windowEndSec: number;
  capturedAt: string;
  entries: number;
  exits: number;
  occupancyAfter: number;
  entryConfidence: number;
  exitConfidence: number;
  doorwayActivityProb: number;
  crowdSurgeProb: number;
  cameraIssueProb: number;
  needsReview: boolean;
  reviewReasons: string[];
  reviewStatus: ReviewStatus;
  thumbnailDataUrl?: string;
  latencyMs: number;
  inputTokens: number;
  model: string;
}

export interface AutomationRule {
  id: AutomationRuleId;
  name: string;
  description: string;
  enabled: boolean;
  threshold?: number;
  cooldownSec?: number;
  sendWebhook?: boolean;
}

export interface AutomationLogEntry {
  id: string;
  ruleId: AutomationRuleId;
  ruleName: string;
  severity: "info" | "warning" | "error" | "success";
  message: string;
  videoName: string;
  videoTimestampSec: number;
  triggeredAt: string;
  webhookStatus?: "skipped" | "sent" | "failed";
  webhookHttpStatus?: number;
  webhookError?: string;
}

export interface QueuedVideo {
  id: string;
  name: string;
  sizeBytes: number;
  durationSec: number | null;
  url: string;
  status: "queued" | "active" | "completed";
  source: "file" | "demo";
  entries: number;
  exits: number;
}

export interface SessionSummary {
  videoName: string;
  totalEntries: number;
  totalExits: number;
  liveOccupancy: number;
  peakOccupancy: number;
  windowsAnalyzed: number;
  windowsSkipped: number;
  avgLatencyMs: number;
  avgConfidence: number;
  totalInputTokens: number;
  exportedAt: string;
}
