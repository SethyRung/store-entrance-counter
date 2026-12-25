import { randomUUID } from "node:crypto";
import type { CameraBufferConfig } from "#server/utils/cctv-camera";
import type {
  CapturedCameraFrames,
  CapturePlan,
  Monitor,
  MonitorWindow,
} from "#server/utils/monitor";
import { WindowScoringQueue, type ScoringQueueOptions } from "#server/utils/scoring-queue";

const BUFFER_MARGIN_SEC = 4;
const MAX_STILL_AGE_MS = 12_000;

function planPeriodMs(plan: CapturePlan) {
  return (plan.kind === "still" ? plan.intervalSec : plan.durationSec) * 1000;
}

/** Schedules one monitor's windows. Each runner has its own queue so monitors can't starve each other. */
export class MonitorRunner<Config = unknown, Result = unknown> {
  #abort?: AbortController;
  #startedAt = 0;
  #nextWindowAt = 0;
  #queue: WindowScoringQueue<Config, Result>;

  constructor(
    readonly monitor: Monitor<Config, Result>,
    options: ScoringQueueOptions,
  ) {
    this.#queue = new WindowScoringQueue(monitor, options);
  }

  get queueStatus() {
    return { active: this.#queue.activeCount, pending: this.#queue.pendingCount };
  }

  canRun(): boolean {
    return this.monitor.isReady() && this.monitor.cameras().length > 0;
  }

  bufferConfig(): CameraBufferConfig | undefined {
    const plan = this.monitor.capturePlan(this.monitor.config());
    if (plan.kind === "still") return undefined;
    const { durationSec, overlapSec, fps } = plan;
    return { fps, retentionMs: (durationSec + overlapSec + BUFFER_MARGIN_SEC) * 1000 };
  }

  /** Identifies the current timing, or null when there is nothing to run. */
  schedule(): string | null {
    return this.canRun() ? JSON.stringify(this.monitor.capturePlan(this.monitor.config())) : null;
  }

  start(now: number) {
    this.#abort ??= new AbortController();
    this.#startedAt = now;
    this.#nextWindowAt = now + planPeriodMs(this.monitor.capturePlan(this.monitor.config()));
  }

  /** Stops new windows; queued ones still finish. */
  stop() {
    this.#startedAt = 0;
    this.#nextWindowAt = 0;
  }

  /** Stops new windows and cancels queued and running ones. */
  abort() {
    this.#queue.clearPending();
    this.#abort?.abort();
    this.#abort = undefined;
    this.stop();
  }

  close() {
    this.#queue.close();
    this.#abort?.abort();
  }

  tick(now: number) {
    if (!this.#abort || !this.#nextWindowAt || now < this.#nextWindowAt || !this.canRun()) return;

    const config = this.monitor.config();
    const plan = this.monitor.capturePlan(config);
    const periodMs = planPeriodMs(plan);
    const scheduledMs = this.#nextWindowAt;
    // After a long stall (such as system sleep), restart from now instead of replaying lost time.
    this.#nextWindowAt = (scheduledMs + periodMs > now ? scheduledMs : now) + periodMs;

    const captured: CapturedCameraFrames[] = [];
    let endMs = now;
    let startMs = now;
    let captureFromMs = now;
    if (plan.kind === "still") {
      for (const entry of this.monitor.cameras()) {
        const { frame } = entry.camera;
        if (frame && now - frame.capturedAt < MAX_STILL_AGE_MS) {
          captured.push({ entry, frames: [frame] });
        }
      }
    } else {
      // Use the scheduled end, not the late tick time, so consecutive windows leave no gap.
      endMs = scheduledMs;
      startMs = endMs - periodMs;
      captureFromMs = Math.max(this.#startedAt, startMs - plan.overlapSec * 1000);
      for (const entry of this.monitor.cameras()) {
        const frames = entry.camera.getBufferedFrames(captureFromMs, endMs);
        if (frames.some((frame) => frame.capturedAt >= startMs)) captured.push({ entry, frames });
      }
    }

    const window: MonitorWindow<Config> = {
      id: randomUUID(),
      startMs,
      endMs,
      captureFromMs,
      overlapSec: Math.max(0, Number(((startMs - captureFromMs) / 1000).toFixed(3))),
      cameraIds: captured.map(({ entry }) => entry.id),
      config,
      signal: this.#abort.signal,
    };
    if (captured.length === 0) this.monitor.discard(window, "skipped");
    else if (this.#queue.isFull) this.monitor.discard(window, "dropped");
    else this.#queue.enqueue({ window, captured });
  }
}
