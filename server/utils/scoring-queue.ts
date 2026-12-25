import type { CountingConfigSummary, CountingWindowRecord } from "#shared/types/counter";
import type { CameraCountingMetadata } from "#shared/utils/settings";
import type { CctvCamera, CctvFrame } from "#server/utils/cctv-camera";
import type { encodeAnnotatedClip } from "#server/utils/clip-encoder";
import type { EntranceClipInput, EntranceWindowCounter } from "#server/utils/count-entrance-window";
import { createDoorwayClipOverlay } from "#server/utils/doorway-clip-overlay";

export interface CameraRuntimeEntry {
  id: string;
  label: string;
  camera: CctvCamera;
  metadata?: CameraCountingMetadata;
}

export type CountingWindowPatch = Partial<
  Omit<
    CountingWindowRecord,
    "id" | "storeDate" | "windowStart" | "windowEnd" | "overlapSec" | "createdAt"
  >
>;

export type ScoredWindowPatch = CountingWindowPatch & {
  completedAt: string;
  entryCount: number | null;
};

export interface DailyTraffic {
  exits: number | null;
  estimatedOccupancy: number | null;
}

export interface WindowPersistence {
  create: (row: CountingWindowRecord) => Promise<void>;
  update: (id: string, patch: CountingWindowPatch) => Promise<void>;
  complete: (
    id: string,
    patch: ScoredWindowPatch,
  ) => Promise<{ dailyTotal: number | null } | undefined>;
  getDailyTotal: (storeDate: string) => Promise<number | null>;
  getDailyTraffic: (storeDate: string) => Promise<DailyTraffic>;
}

export interface CapturedCameraFrames {
  entry: CameraRuntimeEntry;
  frames: CctvFrame[];
}

export interface ScoringJob {
  id: string;
  storeDate: string;
  windowStartIso: string;
  windowEndIso: string;
  captureFromMs: number;
  windowEndMs: number;
  overlapSec: number;
  config: CountingConfigSummary;
  captured: CapturedCameraFrames[];
  signal: AbortSignal;
}

type WindowBaseFields = Pick<
  CountingWindowRecord,
  "id" | "storeDate" | "windowStart" | "windowEnd" | "overlapSec" | "cameraIds" | "status"
> &
  Partial<
    Omit<
      CountingWindowRecord,
      "id" | "storeDate" | "windowStart" | "windowEnd" | "overlapSec" | "cameraIds" | "status"
    >
  >;

export function createWindowRecord(fields: WindowBaseFields): CountingWindowRecord {
  const nowIso = new Date().toISOString();
  return {
    hasEntry: null,
    hasEntryConfidence: null,
    entryCount: null,
    entryCountConfidence: null,
    exitCount: null,
    exitCountConfidence: null,
    exitOverLimit: null,
    overLimit: null,
    overLimitConfidence: null,
    probabilities: null,
    errorMessage: null,
    createdAt: nowIso,
    completedAt: null,
    correction: null,
    ...fields,
  };
}

export interface ScoringQueueCallbacks {
  maxConcurrent: number;
  maxPending: number;
  encodeClip: typeof encodeAnnotatedClip;
  getCounter: () => EntranceWindowCounter;
  persistWindow?: WindowPersistence;
  onWindowSettled: (record: CountingWindowRecord, hasError: boolean) => void;
  onTodayIncremented: (storeDate: string, total: number) => void;
  onQueueChange: () => void;
}

export class WindowScoringQueue {
  #activeJobs = 0;
  #pendingQueue: ScoringJob[] = [];
  #closed = false;

  constructor(private readonly options: ScoringQueueCallbacks) {}

  get activeCount(): number {
    return this.#activeJobs;
  }

  get pendingCount(): number {
    return this.#pendingQueue.length;
  }

  get isFull(): boolean {
    return this.#pendingQueue.length >= this.options.maxPending;
  }

  enqueue(job: ScoringJob) {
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
      if (job.signal.aborted) continue;
      this.#activeJobs++;
      void this.#scoreJob(job).finally(() => {
        this.#activeJobs = Math.max(0, this.#activeJobs - 1);
        this.#drain();
        this.options.onQueueChange();
      });
    }
  }

  async #scoreJob(job: ScoringJob) {
    const countWindow = this.options.getCounter().countWindow;
    if (!countWindow || job.signal.aborted || this.#closed) return;

    const initialRecord = createWindowRecord({
      id: job.id,
      storeDate: job.storeDate,
      windowStart: job.windowStartIso,
      windowEnd: job.windowEndIso,
      overlapSec: job.overlapSec,
      cameraIds: job.captured.map((item) => item.entry.id),
      status: "scoring",
    });

    try {
      await this.options.persistWindow?.create(initialRecord);
      if (job.signal.aborted || this.#closed) {
        await this.#markAborted(job.id);
        return;
      }

      const settledClips = await Promise.allSettled(
        job.captured.map(async (item): Promise<EntranceClipInput> => {
          const doorGeometry = item.entry.metadata?.doorGeometry ?? null;
          const { videoMp4, overlayMode } = await this.options.encodeClip({
            frames: item.frames,
            fps: job.config.clipFps,
            overlapSec: job.overlapSec,
            captureFromMs: job.captureFromMs,
            windowEndMs: job.windowEndMs,
            overlay: doorGeometry && createDoorwayClipOverlay(doorGeometry, item.entry.label),
            signal: job.signal,
          });
          return {
            cameraId: item.entry.id,
            label: item.entry.label,
            viewSide: item.entry.metadata?.viewSide ?? "outside",
            doorNotes: item.entry.metadata?.doorNotes ?? "",
            doorGeometry,
            referenceImage: item.entry.metadata?.referenceImage ?? null,
            overlayMode,
            videoMp4,
          };
        }),
      );

      job.captured.length = 0;
      if (job.signal.aborted || this.#closed) {
        await this.#markAborted(job.id);
        return;
      }

      const clips: EntranceClipInput[] = [];
      let firstEncodeError: unknown;
      for (const item of settledClips) {
        if (item.status === "fulfilled") {
          clips.push(item.value);
        } else if (firstEncodeError === undefined) {
          firstEncodeError = item.reason;
        }
      }

      if (clips.length === 0) {
        throw firstEncodeError instanceof Error
          ? firstEncodeError
          : new Error("All camera clip encodings failed.");
      }

      const contributingIds = clips.map((clip) => clip.cameraId);
      const result = await countWindow(
        {
          clips,
          windowStartIso: job.windowStartIso,
          windowEndIso: job.windowEndIso,
          clipDurationSec: job.config.clipDurationSec,
          overlapSec: job.overlapSec,
          videoResolution: job.config.videoResolution,
          videoProcessing: job.config.videoProcessing,
          minEntryConfidence: job.config.minEntryConfidence,
        },
        job.signal,
      );

      if (job.signal.aborted || this.#closed) {
        await this.#markAborted(job.id);
        return;
      }

      const completedAt = new Date().toISOString();
      const scoredPatch: ScoredWindowPatch = {
        cameraIds: contributingIds,
        status: "scored",
        hasEntry: result.hasEntry,
        hasEntryConfidence: result.hasEntryConfidence,
        entryCount: result.entryCount,
        entryCountConfidence: result.entryCountConfidence,
        exitCount: result.exitCount,
        exitCountConfidence: result.exitCountConfidence,
        exitOverLimit: result.exitOverLimit,
        overLimit: result.overLimit,
        overLimitConfidence: result.overLimitConfidence,
        probabilities: result.probabilities,
        errorMessage: result.errorMessage ?? null,
        completedAt,
      };
      if (this.options.persistWindow) {
        const saved = await this.options.persistWindow.complete(job.id, scoredPatch);
        if (!saved) return;
        if (saved.dailyTotal !== null)
          this.options.onTodayIncremented(job.storeDate, saved.dailyTotal);
      }

      this.options.onWindowSettled(
        { ...initialRecord, ...scoredPatch },
        Boolean(result.errorMessage),
      );
    } catch (error) {
      job.captured.length = 0;
      if (job.signal.aborted || this.#closed) {
        await this.#markAborted(job.id);
        return;
      }
      const message = error instanceof Error ? error.message : "Window scoring failed.";
      const completedAt = new Date().toISOString();
      const errorPatch: CountingWindowPatch = {
        status: "error",
        errorMessage: message,
        completedAt,
      };
      await this.options.persistWindow?.update(job.id, errorPatch).catch(() => {});
      this.options.onWindowSettled({ ...initialRecord, ...errorPatch }, true);
    }
  }

  async #markAborted(id: string) {
    if (this.#closed) return;
    await this.options.persistWindow
      ?.update(id, {
        status: "error",
        errorMessage: "Counting stopped before scoring completed.",
        completedAt: new Date().toISOString(),
      })
      .catch(() => {});
  }
}
