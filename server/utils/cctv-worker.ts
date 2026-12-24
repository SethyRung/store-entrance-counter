import { randomUUID } from "node:crypto";
import { createError } from "h3";
import type {
  CctvCameraStatus,
  CctvOverallCameraStatus,
  CctvPreviewFrameEvent,
  CctvPreviewStatusEvent,
  CctvStatus,
  CountingAction,
  CountingConfigSummary,
  CountingWindowRecord,
} from "#shared/types/counter";
import { DEFAULT_COUNTING_CONFIG } from "#shared/utils/settings";
import type { cctvSession } from "#server/db/schema";
import type { CctvFrame } from "#server/utils/cctv-camera";
import { encodeAnnotatedClip } from "#server/utils/clip-encoder";
import type { EntranceWindowCounter } from "#server/utils/count-entrance-window";
import { formatStoreDate } from "#server/utils/customer-entry-date";
import {
  createWindowRecord,
  WindowScoringQueue,
  type CameraRuntimeEntry,
  type CapturedCameraFrames,
  type DailyTraffic,
  type WindowPersistence,
} from "#server/utils/scoring-queue";

function waitForInterval(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type CountingSession = Pick<typeof cctvSession.$inferSelect, "state" | "cameraId">;

let activeCctvWorker: CctvWorker | undefined;

export function registerActiveCctvWorker(instance?: CctvWorker) {
  activeCctvWorker = instance;
}

export function getActiveCctvWorker(): CctvWorker | undefined {
  return activeCctvWorker;
}

type WorkerOptions = {
  cameras: ReadonlyMap<string, CameraRuntimeEntry>;
  countingConfig?: () => CountingConfigSummary;
  counter: EntranceWindowCounter;
  encodeClip?: typeof encodeAnnotatedClip;
  persistWindow?: WindowPersistence;
  load: () => Promise<CountingSession>;
  save: (session: CountingSession) => Promise<void>;
  maxConcurrentScoring?: number;
  maxPendingWindows?: number;
};

export class CctvWorker {
  #session: CountingSession | null = null;
  #restoreAt = 0;
  #closed = false;
  #closeController = new AbortController();
  #runAbort?: AbortController;
  #countingStartedAt = 0;
  #nextWindowAt = 0;
  #latestWindow: CountingWindowRecord | null = null;
  #todayStoreDate = "";
  #todayEntries: number | null = null;
  #todayTraffic: DailyTraffic | null = null;
  #trafficRequest = 0;
  #countError = false;
  #queue: WindowScoringQueue;
  #commands = Promise.resolve();
  #statusWaiters = new Set<() => void>();
  #timer = setInterval(() => this.#tick(), 250);

  constructor(private readonly options: WorkerOptions) {
    this.#queue = new WindowScoringQueue({
      maxConcurrent: options.maxConcurrentScoring ?? 2,
      maxPending: options.maxPendingWindows ?? 10,
      encodeClip: options.encodeClip ?? encodeAnnotatedClip,
      getCounter: () => this.options.counter,
      persistWindow: options.persistWindow,
      onWindowSettled: (record, hasError) => {
        if (record.status === "scored") void this.refreshDailyTraffic(record.storeDate);
        if (this.#session?.state === "stopped" || this.#closed) return;
        this.#setLatestWindow(record);
        this.#countError = hasError;
        this.#notifyStatus();
      },
      onTodayIncremented: (storeDate, total) => this.notifyDailyEntryUpdated(storeDate, total),
      onQueueChange: () => {
        this.#notifyStatus();
      },
    });
    this.#timer.unref();
    this.#tick();
  }

  get #defaultCameraId() {
    return this.options.cameras.size === 1 ? this.options.cameras.keys().next().value : undefined;
  }

  #getConfig(): CountingConfigSummary {
    return this.options.countingConfig?.() ?? { ...DEFAULT_COUNTING_CONFIG };
  }

  #enabledEntries(): CameraRuntimeEntry[] {
    const entries: CameraRuntimeEntry[] = [];
    for (const entry of this.options.cameras.values()) {
      if (entry.metadata?.enabledForCounting ?? true) {
        entries.push(entry);
      }
    }
    return entries;
  }

  #overallCameraStatus(enabledEntries: readonly CameraRuntimeEntry[]): CctvOverallCameraStatus {
    if (!this.options.cameras.size) return "unconfigured";
    const inspect =
      enabledEntries.length > 0 ? enabledEntries : Array.from(this.options.cameras.values());
    const statuses = inspect.map((entry) => entry.camera.status());
    if (statuses.includes("live")) return "live";
    if (statuses.includes("retrying")) return "retrying";
    if (statuses.includes("connecting")) return "connecting";
    return "idle";
  }

  #setLatestWindow(record: CountingWindowRecord) {
    if (
      !this.#latestWindow ||
      Date.parse(record.windowEnd) >= Date.parse(this.#latestWindow.windowEnd)
    ) {
      this.#latestWindow = record;
    }
  }

  #resetActiveRun(clearLatest: boolean) {
    this.#queue.clearPending();
    this.#runAbort?.abort();
    this.#runAbort = undefined;
    this.#countingStartedAt = 0;
    this.#nextWindowAt = 0;
    this.#countError = false;
    if (clearLatest) {
      this.#latestWindow = null;
    }
  }

  #startWindowSchedule(now: number, cfg: CountingConfigSummary) {
    this.#runAbort ??= new AbortController();
    this.#countingStartedAt = now;
    this.#nextWindowAt = now + cfg.clipDurationSec * 1000;
  }

  getCamera(cameraId = this.#defaultCameraId) {
    if (!this.options.cameras.size) {
      throw createError({ statusCode: 503, statusMessage: "CCTV cameras are not configured." });
    }
    if (!cameraId) {
      throw createError({ statusCode: 400, statusMessage: "Specify a camera ID." });
    }
    const entry = this.options.cameras.get(cameraId);
    if (!entry) throw createError({ statusCode: 404, statusMessage: "Unknown camera." });
    return entry.camera;
  }

  notifyDailyEntryUpdated(date: string, entries: number) {
    if (this.#closed) return;
    const currentStoreDate = formatStoreDate(new Date(), this.#getConfig().storeTimezone);
    if (date === currentStoreDate) {
      if (this.#todayStoreDate !== date) {
        this.#todayStoreDate = date;
        this.#todayTraffic = null;
        void this.refreshDailyTraffic(date);
      }
      this.#todayEntries = entries;
      this.#notifyStatus();
    }
  }

  async refreshDailyTraffic(storeDate: string) {
    const persistence = this.options.persistWindow;
    if (!persistence || this.#closed || storeDate !== this.#todayStoreDate) return;
    const request = ++this.#trafficRequest;
    const traffic = await persistence.getDailyTraffic(storeDate).catch(() => null);
    if (traffic && request === this.#trafficRequest && !this.#closed) {
      this.#todayTraffic = traffic;
      this.#notifyStatus();
    }
  }

  status(): CctvStatus {
    const enabledEntries = this.#enabledEntries();
    return {
      state: this.#session?.state ?? null,
      camera: this.#overallCameraStatus(enabledEntries),
      cameras: Array.from(this.options.cameras.values(), (entry) => ({
        id: entry.id,
        label: entry.label,
        status: entry.camera.status(),
        enabledForCounting: entry.metadata?.enabledForCounting ?? true,
        viewSide: entry.metadata?.viewSide ?? "outside",
        calibrated: Boolean(entry.metadata?.doorGeometry && entry.metadata?.referenceImage),
      })),
      countConfigured: Boolean(this.options.counter.countWindow),
      config: this.#getConfig(),
      queue: {
        active: this.#queue.activeCount,
        pending: this.#queue.pendingCount,
      },
      latestWindow: this.#latestWindow,
      todayEntries: this.#todayEntries,
      todayExits: this.#todayTraffic?.exits ?? null,
      estimatedOccupancy: this.#todayTraffic?.estimatedOccupancy ?? null,
      countError: this.#countError,
    };
  }

  control(action: CountingAction) {
    const command = this.#commands.then(async () => {
      const session = this.#session;
      if (!session || this.#closed) {
        throw createError({ statusCode: 503, statusMessage: "Counting state is unavailable." });
      }
      const next = {
        start: "running",
        resume: "running",
        pause: "paused",
        stop: "stopped",
      } as const;
      const previous = { start: "stopped", resume: "paused", pause: "running" } as const;
      const state = next[action];
      if (state === session.state) return this.status();
      if (action !== "stop" && session.state !== previous[action]) {
        throw createError({ statusCode: 409, statusMessage: "Invalid counting state transition." });
      }

      if (state === "running") {
        if (!this.#enabledEntries().length) {
          throw createError({
            statusCode: 503,
            statusMessage: "No entrance cameras are enabled for counting.",
          });
        }
        if (!this.options.counter.countWindow) {
          throw createError({
            statusCode: 503,
            statusMessage: "Gemini API key is not configured.",
          });
        }
      }

      const updated: CountingSession = { state, cameraId: null };
      try {
        await this.options.save(updated);
      } catch {
        throw createError({ statusCode: 503, statusMessage: "Could not save counting state." });
      }

      this.#session = updated;
      if (state === "running") {
        const cfg = this.#getConfig();
        this.#startWindowSchedule(Date.now(), cfg);
        this.#countError = false;
        void this.#refreshTodayTotal();
      } else if (state === "paused") {
        this.#countingStartedAt = 0;
        this.#nextWindowAt = 0;
      } else {
        this.#resetActiveRun(true);
      }

      this.#tick();
      this.#notifyStatus();
      return this.status();
    });
    this.#commands = command.then(
      () => {},
      () => {},
    );
    return command;
  }

  close() {
    this.#closed = true;
    this.#queue.close();
    this.#runAbort?.abort();
    this.#closeController.abort();
    clearInterval(this.#timer);
    for (const entry of this.options.cameras.values()) entry.camera.close();
    this.#notifyStatus();
  }

  #notifyStatus() {
    if (!this.#statusWaiters.size) return;
    const waiters = Array.from(this.#statusWaiters);
    this.#statusWaiters.clear();
    for (const wake of waiters) wake();
  }

  #waitForStatusChange(signal: AbortSignal, timeoutMs: number): Promise<void> {
    if (signal.aborted || this.#closed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        this.#statusWaiters.delete(done);
        signal.removeEventListener("abort", done);
        clearTimeout(timer);
        resolve();
      };
      this.#statusWaiters.add(done);
      signal.addEventListener("abort", done, { once: true });
      const timer = setTimeout(done, Math.max(0, timeoutMs));
    });
  }

  async *statusEvents(
    signal: AbortSignal,
    options: { intervalMs?: number; keepAliveMs?: number } = {},
  ): AsyncGenerator<string> {
    const intervalMs = options.intervalMs ?? 500;
    const keepAliveMs = options.keepAliveMs ?? 15_000;
    const stop = AbortSignal.any([signal, this.#closeController.signal]);
    if (stop.aborted || this.#closed) return;

    let lastPayload = "";
    let lastSentAt = Date.now();

    yield "retry: 2000\n\n";

    while (!stop.aborted && !this.#closed) {
      const payload = JSON.stringify(this.status());
      if (payload !== lastPayload) {
        lastPayload = payload;
        yield `event: status\ndata: ${payload}\n\n`;
        lastSentAt = Date.now();
      } else if (Date.now() - lastSentAt >= keepAliveMs) {
        yield ": keepalive\n\n";
        lastSentAt = Date.now();
      }

      await this.#waitForStatusChange(stop, intervalMs);
    }
  }

  async *previewEvents(
    signal: AbortSignal,
    options: {
      cameraId?: string;
      cameraIds?: readonly string[];
      intervalMs?: number;
      keepAliveMs?: number;
    } = {},
  ): AsyncGenerator<string> {
    const { cameraId, cameraIds } = options;
    const selectedIds = cameraId || cameraIds ? new Set(cameraId ? [cameraId] : cameraIds) : null;
    const intervalMs = options.intervalMs ?? (cameraId ? 100 : 250);
    const keepAliveMs = options.keepAliveMs ?? 15_000;
    const stop = AbortSignal.any([signal, this.#closeController.signal]);
    if (stop.aborted || this.#closed) return;

    const leases = new Map<string, { entry: CameraRuntimeEntry; release: () => void }>();
    const lastFrames = new Map<string, CctvFrame>();
    const lastStatuses = new Map<string, CctvCameraStatus>();
    let lastSentAt = Date.now();

    const syncLeases = () => {
      for (const [id, lease] of leases) {
        if (this.options.cameras.get(id)?.camera !== lease.entry.camera) {
          lease.release();
          leases.delete(id);
          lastFrames.delete(id);
          lastStatuses.delete(id);
        }
      }
      for (const [id, entry] of this.options.cameras) {
        if (!leases.has(id) && (!selectedIds || selectedIds.has(id))) {
          leases.set(id, { entry, release: entry.camera.acquireViewer() });
        }
      }
    };

    try {
      yield "retry: 2000\n\n";

      while (!stop.aborted && !this.#closed) {
        syncLeases();
        let emitted = false;

        for (const [id, { entry }] of leases) {
          if (stop.aborted || this.#closed) return;
          const status = entry.camera.status();
          const frame = cameraId
            ? entry.camera.frame
            : (entry.camera.gridFrame ?? entry.camera.frame);

          if (status !== lastStatuses.get(id)) {
            lastStatuses.set(id, status);
            if (!frame) lastFrames.delete(id);
            const payload: CctvPreviewStatusEvent = { cameraId: id, status };
            yield `event: status\ndata: ${JSON.stringify(payload)}\n\n`;
            emitted = true;
          }

          if (frame && frame !== lastFrames.get(id)) {
            lastFrames.set(id, frame);
            frame.base64 ??= frame.data.toString("base64");
            const payload: CctvPreviewFrameEvent = {
              cameraId: id,
              capturedAt: frame.capturedAt,
              mimeType: "image/jpeg",
              data: frame.base64,
            };
            yield `event: frame\ndata: ${JSON.stringify(payload)}\n\n`;
            emitted = true;
          }
        }

        if (emitted) {
          lastSentAt = Date.now();
        } else if (Date.now() - lastSentAt >= keepAliveMs) {
          yield ": keepalive\n\n";
          lastSentAt = Date.now();
        }

        try {
          await waitForInterval(intervalMs, stop);
        } catch {
          return;
        }
      }
    } finally {
      for (const lease of leases.values()) lease.release();
      leases.clear();
      lastFrames.clear();
      lastStatuses.clear();
    }
  }

  reload(apply: () => void) {
    const task = this.#commands.then(async () => {
      apply();
      if (this.#session && !this.#closed) {
        const missingCameras = this.#enabledEntries().length === 0;
        const missingCounter = !this.options.counter.countWindow;
        if (this.#session.state !== "stopped" && (missingCameras || missingCounter)) {
          const stopped: CountingSession = { state: "stopped", cameraId: null };
          this.#session = stopped;
          this.#resetActiveRun(true);
          await this.options.save(stopped).catch(() => {});
        } else if (this.#session.state === "running") {
          this.#startWindowSchedule(Date.now(), this.#getConfig());
        }
      }
      this.#countError = false;
      this.#tick();
      await this.#refreshTodayTotal();
      this.#notifyStatus();
      return this.status();
    });
    this.#commands = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  async #refreshTodayTotal(targetStoreDate?: string) {
    if (!this.options.persistWindow || this.#closed) return;
    const storeDate =
      targetStoreDate ?? formatStoreDate(new Date(), this.#getConfig().storeTimezone);
    if (this.#todayStoreDate !== storeDate) {
      this.#todayStoreDate = storeDate;
      this.#todayEntries = null;
      this.#todayTraffic = null;
    }
    const previousEntries = this.#todayEntries;
    const traffic = this.refreshDailyTraffic(storeDate);
    const total = await this.options.persistWindow.getDailyTotal(storeDate).catch(() => null);
    if (
      total !== null &&
      storeDate === this.#todayStoreDate &&
      this.#todayEntries === previousEntries &&
      !this.#closed
    ) {
      this.#todayEntries = total;
      this.#notifyStatus();
    }
    await traffic;
  }

  #tick() {
    if (this.#closed) return;
    const now = Date.now();
    if (this.#session === null && now >= this.#restoreAt) {
      this.#restoreAt = Infinity;
      void this.options.load().then(
        (session) => {
          this.#session = {
            state: session.state,
            cameraId: null,
          };
          if (session.state === "running") {
            this.#startWindowSchedule(Date.now(), this.#getConfig());
          }
          void this.#refreshTodayTotal();
          this.#tick();
          this.#notifyStatus();
        },
        () => {
          this.#restoreAt = Date.now() + 2000;
        },
      );
    }

    const cfg = this.#getConfig();
    const currentStoreDate = formatStoreDate(new Date(now), cfg.storeTimezone);
    if (this.#todayStoreDate && currentStoreDate !== this.#todayStoreDate) {
      void this.#refreshTodayTotal(currentStoreDate);
    }

    const enabledEntries = this.#enabledEntries();
    const enabledSet = new Set(enabledEntries.map((entry) => entry.id));
    const shouldCount =
      this.#session?.state === "running" &&
      Boolean(this.options.counter.countWindow) &&
      enabledEntries.length > 0;
    const bufferConfig = {
      fps: cfg.clipFps,
      retentionMs: (cfg.clipDurationSec + cfg.clipOverlapSec + 4) * 1000,
    };

    for (const [id, entry] of this.options.cameras) {
      entry.camera.tick(shouldCount && enabledSet.has(id), now, bufferConfig);
    }

    if (shouldCount && this.#nextWindowAt > 0 && now >= this.#nextWindowAt) {
      this.#captureAndEnqueueWindow(now, cfg, enabledEntries);
    }
  }

  #captureAndEnqueueWindow(
    now: number,
    cfg: CountingConfigSummary,
    enabledEntries: readonly CameraRuntimeEntry[],
  ) {
    const windowEnd = now;
    const windowStart = now - cfg.clipDurationSec * 1000;
    const captureFrom = Math.max(
      this.#countingStartedAt || windowStart,
      windowStart - cfg.clipOverlapSec * 1000,
    );
    const effectiveOverlapSec = Math.max(
      0,
      Number(((windowStart - captureFrom) / 1000).toFixed(3)),
    );
    this.#nextWindowAt = now + cfg.clipDurationSec * 1000;

    const captured: CapturedCameraFrames[] = [];
    for (const entry of enabledEntries) {
      const frames = entry.camera.getBufferedFrames(captureFrom, windowEnd);
      if (frames.length === 0 || !frames.some((frame) => frame.capturedAt >= windowStart)) {
        continue;
      }
      captured.push({ entry, frames });
    }

    const storeDate = formatStoreDate(new Date(windowEnd), cfg.storeTimezone);
    const windowStartIso = new Date(windowStart).toISOString();
    const windowEndIso = new Date(windowEnd).toISOString();
    const nowIso = new Date(now).toISOString();

    if (captured.length === 0) {
      const skipped = createWindowRecord({
        id: randomUUID(),
        storeDate,
        windowStart: windowStartIso,
        windowEnd: windowEndIso,
        overlapSec: effectiveOverlapSec,
        cameraIds: [],
        status: "skipped",
        errorMessage: "No live camera frames captured for window.",
        createdAt: nowIso,
        completedAt: nowIso,
      });
      this.#setLatestWindow(skipped);
      void this.options.persistWindow?.create(skipped).catch(() => {});
      this.#notifyStatus();
      return;
    }

    if (this.#queue.isFull) {
      const dropped = createWindowRecord({
        id: randomUUID(),
        storeDate,
        windowStart: windowStartIso,
        windowEnd: windowEndIso,
        overlapSec: effectiveOverlapSec,
        cameraIds: captured.map((item) => item.entry.id),
        status: "dropped",
        errorMessage: "Scoring queue full; window dropped.",
        createdAt: nowIso,
        completedAt: nowIso,
      });
      this.#setLatestWindow(dropped);
      void this.options.persistWindow?.create(dropped).catch(() => {});
      this.#notifyStatus();
      return;
    }

    this.#runAbort ??= new AbortController();
    this.#queue.enqueue({
      id: randomUUID(),
      storeDate,
      windowStartIso,
      windowEndIso,
      captureFromMs: captureFrom,
      windowEndMs: windowEnd,
      overlapSec: effectiveOverlapSec,
      config: cfg,
      captured,
      signal: this.#runAbort.signal,
    });
  }
}
