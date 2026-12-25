import type { CameraCountingMetadata } from "#shared/utils/settings";
import type { CctvCamera, CctvFrame } from "#server/utils/cctv-camera";

export interface CameraRuntimeEntry {
  id: string;
  label: string;
  camera: CctvCamera;
  metadata?: CameraCountingMetadata;
}

export interface CapturedCameraFrames {
  entry: CameraRuntimeEntry;
  frames: CctvFrame[];
}

export type CapturePlan =
  | { kind: "clip"; durationSec: number; overlapSec: number; fps: number }
  /** One full-size frame per camera, for features that read a scene rather than movement. */
  | { kind: "still"; intervalSec: number };

export interface MonitorWindow<Config = unknown> {
  id: string;
  startMs: number;
  endMs: number;
  captureFromMs: number;
  /** Context actually available, which is shorter than planned right after a start. */
  overlapSec: number;
  cameraIds: string[];
  /** Settings when the window closed, so a later save can't change a queued window. */
  config: Config;
  signal: AbortSignal;
}

/**
 * One CCTV analysis feature. `MonitorRunner` schedules and queues its windows and calls
 * either `discard`, or `begin` → `analyze` → `complete`. A started window that doesn't
 * finish ends in `fail`, or in `cancel` when counting stops.
 */
export interface Monitor<Config = unknown, Result = unknown> {
  readonly type: string;
  isReady(): boolean;
  cameras(): CameraRuntimeEntry[];
  config(): Config;
  capturePlan(config: Config): CapturePlan;
  discard(window: MonitorWindow<Config>, reason: "skipped" | "dropped"): void;
  begin(window: MonitorWindow<Config>): Promise<void>;
  /** Empty `captured` once encoded; waiting on the model would otherwise pin every frame. */
  analyze(window: MonitorWindow<Config>, captured: CapturedCameraFrames[]): Promise<Result>;
  complete(window: MonitorWindow<Config>, result: Result): Promise<void>;
  fail(window: MonitorWindow<Config>, error: unknown): Promise<void>;
  cancel(window: MonitorWindow<Config>): Promise<void>;
}
