import { createError } from "h3";
import type { cctvSession } from "../db/schema";
import type { CctvCamera } from "./cctv-camera";
import type { PeopleCounter } from "./count-people";

export type CountingAction = "start" | "pause" | "resume" | "stop";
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
  #analysis?: AbortController;
  #sampleAt = 0;
  #latest: (Count & { capturedAt: string }) | null = null;
  #countError = false;
  #commands = Promise.resolve();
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
    clearInterval(this.#timer);
    for (const camera of this.options.cameras.values()) camera.close();
    this.#analysis?.abort();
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
        })
        .catch(() => {
          if (!signal.aborted) this.#countError = true;
        })
        .finally(() => {
          this.#analysis = undefined;
        });
    }
  }
}
