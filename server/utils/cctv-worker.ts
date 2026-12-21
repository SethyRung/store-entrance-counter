import { createError } from "h3";
import type {
  CctvCameraStatus,
  CctvPreviewFrameEvent,
  CctvPreviewStatusEvent,
  CountingAction,
} from "../../shared/types/counter";
import type { cctvSession } from "../db/schema";
import type { CctvCamera, CctvFrame } from "./cctv-camera";
import type { PeopleCounter } from "./count-people";

function defaultGridIntervalMs(cameraCount: number) {
  if (cameraCount <= 4) return 50;
  if (cameraCount <= 8) return 80;
  return 125;
}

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

type Count = Awaited<ReturnType<NonNullable<PeopleCounter["count"]>>>;
type WorkerOptions = {
  cameras: ReadonlyMap<string, CctvCamera>;
  cameraLabels?: ReadonlyMap<string, string>;
  counter: PeopleCounter;
  load: () => Promise<CountingSession>;
  save: (session: CountingSession) => Promise<void>;
};

export class CctvWorker {
  #session: CountingSession | null = null;
  #restoreAt = 0;
  #closed = false;
  #closeController = new AbortController();
  #analysis?: AbortController;
  #sampleAt = 0;
  #latest: (Count & { capturedAt: string }) | null = null;
  #countError = false;
  #commands = Promise.resolve();
  #statusWaiters = new Set<() => void>();
  #timer = setInterval(() => this.#tick(), 250);

  constructor(private readonly options: WorkerOptions) {
    this.#timer.unref();
    this.#tick();
  }

  get #defaultCameraId() {
    return this.options.cameras.size === 1 ? this.options.cameras.keys().next().value : undefined;
  }

  getCamera(cameraId = this.#defaultCameraId) {
    if (!this.options.cameras.size) {
      throw createError({ statusCode: 503, statusMessage: "CCTV cameras are not configured." });
    }
    if (!cameraId) {
      throw createError({ statusCode: 400, statusMessage: "Specify a camera ID." });
    }
    const camera = this.options.cameras.get(cameraId);
    if (!camera) throw createError({ statusCode: 404, statusMessage: "Unknown camera." });
    return camera;
  }

  status() {
    const cameraId = this.#session?.cameraId ?? null;
    const previewId = cameraId ?? this.#defaultCameraId;
    const camera = previewId ? this.options.cameras.get(previewId)?.status() : undefined;

    return {
      state: this.#session?.state ?? null,
      camera: camera ?? (this.options.cameras.size ? "idle" : "unconfigured"),
      cameraId,
      cameras: Array.from(this.options.cameras, ([id, source]) => ({
        id,
        label: this.options.cameraLabels?.get(id) ?? id,
        status: source.status(),
      })),
      countMode: this.options.counter.mode,
      countConfigured: Boolean(this.options.counter.count),
      latest: this.#latest,
      countError: this.#countError,
    };
  }

  control(action: CountingAction, requestedCameraId?: string) {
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
      const cameraId =
        action === "start"
          ? (requestedCameraId ?? session.cameraId ?? this.#defaultCameraId ?? null)
          : session.cameraId;
      if (state === session.state && cameraId === session.cameraId) return this.status();
      if (action !== "stop" && session.state !== previous[action]) {
        throw createError({ statusCode: 409, statusMessage: "Invalid counting state transition." });
      }
      if (state === "running") {
        this.getCamera(cameraId ?? undefined);
        if (!this.options.counter.count) {
          throw createError({ statusCode: 503, statusMessage: "Counting is not configured." });
        }
      }

      const updated = { state, cameraId: state === "stopped" ? null : cameraId };
      try {
        await this.options.save(updated);
      } catch {
        throw createError({ statusCode: 503, statusMessage: "Could not save counting state." });
      }
      this.#session = updated;
      this.#countError = false;
      this.#sampleAt = 0;
      if (state !== "running") this.#analysis?.abort();
      if (state === "stopped") this.#latest = null;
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
    this.#closeController.abort();
    clearInterval(this.#timer);
    for (const camera of this.options.cameras.values()) camera.close();
    this.#analysis?.abort();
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
    options: { intervalMs?: number; keepAliveMs?: number } = {},
  ): AsyncGenerator<string> {
    const keepAliveMs = options.keepAliveMs ?? 15_000;
    const stop = AbortSignal.any([signal, this.#closeController.signal]);
    if (stop.aborted || this.#closed) return;

    const leases = new Map<string, { camera: CctvCamera; release: () => void }>();
    const lastFrames = new Map<string, CctvFrame>();
    const lastStatuses = new Map<string, CctvCameraStatus>();
    let lastSentAt = Date.now();

    const syncLeases = () => {
      for (const [id, lease] of leases) {
        if (this.options.cameras.get(id) !== lease.camera) {
          lease.release();
          leases.delete(id);
          lastFrames.delete(id);
          lastStatuses.delete(id);
        }
      }
      for (const [id, camera] of this.options.cameras) {
        if (!leases.has(id)) {
          leases.set(id, { camera, release: camera.acquireViewer() });
        }
      }
    };

    try {
      yield "retry: 2000\n\n";

      while (!stop.aborted && !this.#closed) {
        syncLeases();
        let emitted = false;

        for (const [id, { camera }] of leases) {
          if (stop.aborted || this.#closed) return;
          const status = camera.status();
          const frame = camera.gridFrame ?? camera.frame;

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

        const waitMs = options.intervalMs ?? defaultGridIntervalMs(leases.size);
        try {
          await waitForInterval(waitMs, stop);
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
        const invalidCamera =
          !this.#session.cameraId || !this.options.cameras.has(this.#session.cameraId);
        const missingCounter = !this.options.counter.count;
        if (this.#session.state !== "stopped" && (invalidCamera || missingCounter)) {
          const stopped: CountingSession = { state: "stopped", cameraId: null };
          this.#session = stopped;
          this.#latest = null;
          await this.options.save(stopped).catch(() => {});
        }
      }
      this.#analysis?.abort();
      this.#countError = false;
      this.#sampleAt = 0;
      this.#tick();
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
          this.#session = {
            ...session,
            cameraId:
              session.state === "stopped"
                ? null
                : (session.cameraId ?? this.#defaultCameraId ?? null),
          };
          this.#tick();
          this.#notifyStatus();
        },
        () => {
          this.#restoreAt = Date.now() + 2000;
        },
      );
    }

    const shouldCount = this.#session?.state === "running" && this.options.counter.count;
    const cameraId = this.#session?.cameraId;
    for (const [id, camera] of this.options.cameras)
      camera.tick(Boolean(shouldCount) && id === cameraId, now);

    const frame = cameraId ? this.options.cameras.get(cameraId)?.frame : undefined;
    if (
      shouldCount &&
      !this.#analysis &&
      now >= this.#sampleAt &&
      frame &&
      now - frame.capturedAt <= 2000
    ) {
      this.#analysis = new AbortController();
      this.#sampleAt = now + 5000;
      const signal = this.#analysis.signal;
      void shouldCount({ data: frame.data, mimeType: "image/jpeg" }, signal)
        .then((count) => {
          if (signal.aborted) return;
          this.#latest = { ...count, capturedAt: new Date(frame.capturedAt).toISOString() };
          this.#countError = false;
          this.#notifyStatus();
        })
        .catch(() => {
          if (!signal.aborted) {
            this.#countError = true;
            this.#notifyStatus();
          }
        })
        .finally(() => {
          this.#analysis = undefined;
        });
    }
  }
}
