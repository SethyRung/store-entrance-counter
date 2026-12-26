import { createError } from "h3";
import type {
  CctvCameraStatus,
  CctvOverallCameraStatus,
  CctvPreviewFrameEvent,
  CctvPreviewStatusEvent,
  CctvStatus,
  CountingAction,
  CountingConfigSummary,
} from "#shared/types/counter";
import type { TableDiaryConfig } from "#shared/types/tables";
import { DEFAULT_COUNTING_CONFIG } from "#shared/utils/settings";
import { DEFAULT_TABLE_DIARY_CONFIG } from "#shared/utils/tables";
import type { cctvSession } from "#server/db/schema";
import type { CameraBufferConfig, CctvFrame } from "#server/utils/cctv-camera";
import { encodeAnnotatedClip } from "#server/utils/clip-encoder";
import type { EntranceWindowCounter } from "#server/utils/count-entrance-window";
import type { OrderCounter } from "#server/utils/count-orders";
import type { OrderCheck } from "#server/utils/daily-traffic";
import { EntranceMonitor, type WindowPersistence } from "#server/utils/entrance-monitor";
import type { CameraRuntimeEntry } from "#server/utils/monitor";
import { MonitorRunner } from "#server/utils/monitor-runner";
import { OrderMonitor } from "#server/utils/order-monitor";
import type { TableReader } from "#server/utils/read-tables";
import { TableMonitor, type TableCheckPersistence } from "#server/utils/table-monitor";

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
  tableDiaryConfig?: () => TableDiaryConfig;
  tableReader?: TableReader;
  tableChecks?: TableCheckPersistence;
  orderCounter?: OrderCounter;
  saveOrderCheck?: (storeDate: string, check: OrderCheck) => Promise<void>;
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
  #entrance: EntranceMonitor;
  #entranceRunner: MonitorRunner;
  #tables: TableMonitor;
  #orders: OrderMonitor;
  /** Add a runner here to analyze the same cameras for another feature. */
  #runners: MonitorRunner[];
  #commands = Promise.resolve();
  #statusWaiters = new Set<() => void>();
  #timer = setInterval(() => this.#tick(), 250);

  constructor(private readonly options: WorkerOptions) {
    const onChange = () => this.#notifyStatus();
    this.#entrance = new EntranceMonitor({
      cameras: options.cameras,
      config: () => this.#getConfig(),
      counter: () => this.options.counter,
      encodeClip: options.encodeClip ?? encodeAnnotatedClip,
      persistWindow: options.persistWindow,
      onChange,
    });
    this.#entranceRunner = new MonitorRunner(this.#entrance, {
      maxConcurrent: options.maxConcurrentScoring ?? 2,
      maxPending: options.maxPendingWindows ?? 10,
      onQueueChange: onChange,
    });
    this.#tables = new TableMonitor({
      cameras: options.cameras,
      config: () => ({
        ...(this.options.tableDiaryConfig?.() ?? DEFAULT_TABLE_DIARY_CONFIG),
        storeTimezone: this.#getConfig().storeTimezone,
      }),
      reader: () => this.options.tableReader ?? {},
      persistence: options.tableChecks,
      onChange,
    });
    this.#orders = new OrderMonitor({
      cameras: options.cameras,
      config: () => this.#getConfig(),
      counter: () => this.options.orderCounter ?? {},
      encodeClip: options.encodeClip ?? encodeAnnotatedClip,
      save: options.saveOrderCheck,
      onSaved: (storeDate) => void this.#entrance.refreshDailyTraffic(storeDate),
      onChange,
    });
    this.#runners = [
      this.#entranceRunner,
      new MonitorRunner(this.#orders, { maxConcurrent: 1, maxPending: 5, onQueueChange: onChange }),
      // One at a time: the timeline needs checks in order.
      new MonitorRunner(this.#tables, { maxConcurrent: 1, maxPending: 1, onQueueChange: onChange }),
    ];
    this.#timer.unref();
    this.#tick();
  }

  get #defaultCameraId() {
    return this.options.cameras.size === 1 ? this.options.cameras.keys().next().value : undefined;
  }

  #getConfig(): CountingConfigSummary {
    return this.options.countingConfig?.() ?? { ...DEFAULT_COUNTING_CONFIG };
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

  #canRun() {
    return this.#runners.some((runner) => runner.canRun());
  }

  #abortRun() {
    for (const runner of this.#runners) runner.abort();
    this.#entrance.clearRun();
    this.#orders.clearError();
    this.#tables.clearError();
  }

  #startRunners() {
    const now = Date.now();
    for (const runner of this.#runners) runner.start(now);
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
    this.#entrance.notifyDailyEntryUpdated(date, entries);
  }

  refreshDailyTraffic(storeDate: string) {
    return this.#entrance.refreshDailyTraffic(storeDate);
  }

  status(): CctvStatus {
    const traffic = this.#entrance.traffic;
    return {
      state: this.#session?.state ?? null,
      camera: this.#overallCameraStatus(this.#runners.flatMap(({ monitor }) => monitor.cameras())),
      cameras: Array.from(this.options.cameras.values(), (entry) => ({
        id: entry.id,
        label: entry.label,
        status: entry.camera.status(),
        viewSide: entry.metadata?.viewSide ?? "outside",
        calibrated: Boolean(entry.metadata?.doorGeometry),
      })),
      countConfigured: this.#runners.some(({ monitor }) => monitor.isReady()),
      config: this.#getConfig(),
      queue: this.#entranceRunner.queueStatus,
      ...this.#entrance.status(),
      orders: {
        configured: this.#orders.cameras().length > 0,
        today: traffic?.orders ?? null,
        missedWalkIns: traffic?.missedWalkIns ?? 0,
        noRecentOrders: traffic?.noRecentOrders ?? false,
        error: this.#orders.error,
      },
      tables: this.#tables.status(),
    };
  }

  control(action: CountingAction) {
    const command = this.#commands.then(async () => {
      const session = this.#session;
      if (!session || this.#closed) {
        throw createError({ statusCode: 503, statusMessage: "Counting state is unavailable." });
      }
      const state = action === "start" ? "running" : "stopped";
      if (state === session.state) return this.status();

      if (state === "running") {
        if (!this.#runners.some(({ monitor }) => monitor.cameras().length)) {
          throw createError({
            statusCode: 503,
            statusMessage: "No cameras are set up for monitoring.",
          });
        }
        if (!this.#canRun()) {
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
        this.#startRunners();
        this.#entrance.clearError();
        this.#orders.clearError();
        this.#tables.clearError();
        void this.#entrance.refreshToday();
      } else {
        for (const runner of this.#runners) runner.stop();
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
    this.#entrance.close();
    for (const runner of this.#runners) runner.close();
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
      const schedules = this.#runners.map((runner) => runner.schedule());
      apply();
      if (this.#session && !this.#closed) {
        if (this.#session.state !== "stopped" && !this.#canRun()) {
          const stopped: CountingSession = { state: "stopped", cameraId: null };
          this.#session = stopped;
          this.#abortRun();
          await this.options.save(stopped).catch(() => {});
        } else if (this.#session.state === "running") {
          // Restarting an unchanged runner would lose the footage of its current window.
          const now = Date.now();
          this.#runners.forEach((runner, index) => {
            const schedule = runner.schedule();
            if (schedule === schedules[index]) return;
            if (schedule) runner.start(now);
            else runner.stop();
          });
        }
      }
      this.#entrance.clearError();
      this.#orders.clearError();
      this.#tables.clearError();
      this.#tick();
      await Promise.all([this.#entrance.refreshToday(), this.#tables.restore()]);
      this.#notifyStatus();
      return this.status();
    });
    this.#commands = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  #tick() {
    if (this.#closed) return;
    const now = Date.now();
    if (this.#session === null && now >= this.#restoreAt) {
      this.#restoreAt = Infinity;
      void this.options.load().then(
        (session) => {
          const state = session.state === "running" && this.#canRun() ? "running" : "stopped";
          this.#session = { state, cameraId: null };
          if (state === "running") this.#startRunners();
          else if (session.state === "running") {
            // In the command queue, so it can't overwrite a start that follows it.
            const stopped = this.#session;
            this.#commands = this.#commands.then(() => this.options.save(stopped)).catch(() => {});
          }
          void this.#entrance.refreshToday();
          void this.#tables.restore();
          this.#tick();
          this.#notifyStatus();
        },
        () => {
          this.#restoreAt = Date.now() + 2000;
        },
      );
    }

    this.#entrance.rollOverStoreDate();

    const running =
      this.#session?.state === "running" ? this.#runners.filter((runner) => runner.canRun()) : [];
    const active = new Set<string>();
    const buffers = new Map<string, CameraBufferConfig>();
    for (const runner of running) {
      const buffer = runner.bufferConfig();
      for (const { id } of runner.monitor.cameras()) {
        active.add(id);
        if (!buffer) continue;
        const shared = buffers.get(id);
        buffers.set(id, {
          fps: Math.max(buffer.fps, shared?.fps ?? 0),
          retentionMs: Math.max(buffer.retentionMs, shared?.retentionMs ?? 0),
        });
      }
    }
    for (const [id, entry] of this.options.cameras) {
      entry.camera.tick(active.has(id), now, buffers.get(id));
    }
    for (const runner of running) runner.tick(now);
  }
}
