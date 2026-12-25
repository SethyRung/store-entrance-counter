import type { CapturedCameraFrames, Monitor, MonitorWindow } from "#server/utils/monitor";

export interface ScoringJob<Config = unknown> {
  window: MonitorWindow<Config>;
  captured: CapturedCameraFrames[];
}

export interface ScoringQueueOptions {
  maxConcurrent: number;
  maxPending: number;
  onQueueChange: () => void;
}

export class WindowScoringQueue<Config = unknown, Result = unknown> {
  #activeJobs = 0;
  #pendingQueue: ScoringJob<Config>[] = [];
  #closed = false;

  constructor(
    private readonly monitor: Monitor<Config, Result>,
    private readonly options: ScoringQueueOptions,
  ) {}

  get activeCount(): number {
    return this.#activeJobs;
  }

  get pendingCount(): number {
    return this.#pendingQueue.length;
  }

  get isFull(): boolean {
    return this.#pendingQueue.length >= this.options.maxPending;
  }

  enqueue(job: ScoringJob<Config>) {
    this.#pendingQueue.push(job);
    this.#drain();
    this.options.onQueueChange();
  }

  clearPending() {
    this.#pendingQueue.length = 0;
  }

  close() {
    this.#closed = true;
    this.clearPending();
  }

  #drain() {
    while (
      this.#activeJobs < this.options.maxConcurrent &&
      this.#pendingQueue.length > 0 &&
      !this.#closed
    ) {
      const job = this.#pendingQueue.shift()!;
      if (job.window.signal.aborted) continue;
      this.#activeJobs++;
      void this.#scoreJob(job)
        .catch(() => {})
        .finally(() => {
          job.captured.length = 0;
          this.#activeJobs = Math.max(0, this.#activeJobs - 1);
          this.#drain();
          this.options.onQueueChange();
        });
    }
  }

  async #scoreJob({ window, captured }: ScoringJob<Config>) {
    const isStopped = () => window.signal.aborted || this.#closed;
    if (!this.monitor.isReady() || isStopped()) return;

    try {
      await this.monitor.begin(window);
      if (isStopped()) return await this.#cancel(window);
      const result = await this.monitor.analyze(window, captured);
      if (isStopped()) return await this.#cancel(window);
      await this.monitor.complete(window, result);
    } catch (error) {
      if (isStopped()) await this.#cancel(window);
      else await this.monitor.fail(window, error);
    }
  }

  async #cancel(window: MonitorWindow<Config>) {
    // After shutdown the database may be gone; the next boot marks leftover rows instead.
    if (!this.#closed) await this.monitor.cancel(window);
  }
}
