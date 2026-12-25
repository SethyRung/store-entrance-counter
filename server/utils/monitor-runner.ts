import { randomUUID } from "node:crypto";
import type { CameraBufferConfig } from "#server/utils/cctv-camera";
import type { CapturedCameraFrames, Monitor, MonitorWindow } from "#server/utils/monitor";
import { WindowScoringQueue, type ScoringQueueOptions } from "#server/utils/scoring-queue";

const BUFFER_MARGIN_SEC = 4;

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

  bufferConfig(): CameraBufferConfig {
    const { durationSec, overlapSec, fps } = this.monitor.capturePlan(this.monitor.config());
    return { fps, retentionMs: (durationSec + overlapSec + BUFFER_MARGIN_SEC) * 1000 };
  }

  start(now: number) {
    this.#abort ??= new AbortController();
    this.#startedAt = now;
    this.#nextWindowAt = now + this.monitor.capturePlan(this.monitor.config()).durationSec * 1000;
  }

  /** Stops new windows; queued ones still finish. */
  pause() {
    this.#startedAt = 0;
    this.#nextWindowAt = 0;
  }

  stop() {
    this.#queue.clearPending();
    this.#abort?.abort();
    this.#abort = undefined;
    this.pause();
  }

  close() {
    this.#queue.close();
    this.#abort?.abort();
  }

  tick(now: number) {
    if (!this.#abort || !this.#nextWindowAt || now < this.#nextWindowAt || !this.canRun()) return;

    const config = this.monitor.config();
    const plan = this.monitor.capturePlan(config);
    const durationMs = plan.durationSec * 1000;
    // Use the scheduled end, not the late tick time, so consecutive windows leave no gap.
    const endMs = this.#nextWindowAt;
    const startMs = endMs - durationMs;
    const captureFromMs = Math.max(this.#startedAt, startMs - plan.overlapSec * 1000);
    // After a long stall (such as system sleep), restart from now instead of replaying lost time.
    this.#nextWindowAt = (endMs + durationMs > now ? endMs : now) + durationMs;

    const captured: CapturedCameraFrames[] = [];
    for (const entry of this.monitor.cameras()) {
      const frames = entry.camera.getBufferedFrames(captureFromMs, endMs);
      if (frames.some((frame) => frame.capturedAt >= startMs)) captured.push({ entry, frames });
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
