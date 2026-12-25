import type { CountingConfigSummary, CountingWindowRecord } from "#shared/types/counter";
import type { encodeAnnotatedClip } from "#server/utils/clip-encoder";
import type {
  EntranceClipInput,
  EntranceWindowCounter,
  EntranceWindowDecisionResult,
} from "#server/utils/count-entrance-window";
import { formatStoreDate } from "#server/utils/customer-entry-date";
import { createDoorwayClipOverlay } from "#server/utils/doorway-clip-overlay";
import type {
  CameraRuntimeEntry,
  CapturedCameraFrames,
  CapturePlan,
  Monitor,
  MonitorWindow,
} from "#server/utils/monitor";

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

type EntranceWindow = MonitorWindow<CountingConfigSummary>;

interface EntranceMonitorOptions {
  cameras: ReadonlyMap<string, CameraRuntimeEntry>;
  config: () => CountingConfigSummary;
  counter: () => EntranceWindowCounter;
  encodeClip: typeof encodeAnnotatedClip;
  persistWindow?: WindowPersistence;
  onChange: () => void;
}

interface EntranceAnalysis {
  cameraIds: string[];
  decision: EntranceWindowDecisionResult;
}

const DISCARD_MESSAGES = {
  skipped: "No live camera frames captured for window.",
  dropped: "Scoring queue full; window dropped.",
} as const;

function createWindowRecord(
  window: EntranceWindow,
  status: CountingWindowRecord["status"],
): CountingWindowRecord {
  return {
    id: window.id,
    storeDate: formatStoreDate(new Date(window.endMs), window.config.storeTimezone),
    windowStart: new Date(window.startMs).toISOString(),
    windowEnd: new Date(window.endMs).toISOString(),
    overlapSec: window.overlapSec,
    cameraIds: window.cameraIds,
    status,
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
    createdAt: new Date().toISOString(),
    completedAt: null,
    correction: null,
  };
}

export class EntranceMonitor implements Monitor<CountingConfigSummary, EntranceAnalysis> {
  readonly type = "entrance";
  #closed = false;
  #records = new WeakMap<EntranceWindow, CountingWindowRecord>();
  #latestWindow: CountingWindowRecord | null = null;
  #countError = false;
  #todayStoreDate = "";
  #todayEntries: number | null = null;
  #todayTraffic: DailyTraffic | null = null;
  #trafficRequest = 0;

  constructor(private readonly options: EntranceMonitorOptions) {}

  isReady() {
    return Boolean(this.options.counter().countWindow);
  }

  cameras() {
    return Array.from(this.options.cameras.values()).filter(
      (entry) => entry.metadata?.enabledForCounting ?? true,
    );
  }

  config() {
    return this.options.config();
  }

  capturePlan(config: CountingConfigSummary): CapturePlan {
    return {
      kind: "clip",
      durationSec: config.clipDurationSec,
      overlapSec: config.clipOverlapSec,
      fps: config.clipFps,
    };
  }

  status() {
    return {
      latestWindow: this.#latestWindow,
      todayEntries: this.#todayEntries,
      todayExits: this.#todayTraffic?.exits ?? null,
      estimatedOccupancy: this.#todayTraffic?.estimatedOccupancy ?? null,
      countError: this.#countError,
    };
  }

  clearError() {
    this.#countError = false;
  }

  clearRun() {
    this.#countError = false;
    this.#latestWindow = null;
  }

  close() {
    this.#closed = true;
  }

  discard(window: EntranceWindow, reason: "skipped" | "dropped") {
    const record = createWindowRecord(window, reason);
    record.errorMessage = DISCARD_MESSAGES[reason];
    record.completedAt = record.createdAt;
    this.#setLatestWindow(record);
    void this.options.persistWindow?.create(record).catch(() => {});
    this.options.onChange();
  }

  async begin(window: EntranceWindow) {
    const record = createWindowRecord(window, "scoring");
    this.#records.set(window, record);
    await this.options.persistWindow?.create(record);
  }

  async analyze(
    window: EntranceWindow,
    captured: CapturedCameraFrames[],
  ): Promise<EntranceAnalysis> {
    const { config, signal } = window;
    const { countWindow } = this.options.counter();
    if (!countWindow) throw new Error("Gemini API key is not configured.");

    const settledClips = await Promise.allSettled(
      captured.map(async ({ entry, frames }): Promise<EntranceClipInput> => {
        const doorGeometry = entry.metadata?.doorGeometry ?? null;
        const { videoMp4, overlayMode } = await this.options.encodeClip({
          frames,
          fps: config.clipFps,
          overlapSec: window.overlapSec,
          captureFromMs: window.captureFromMs,
          windowEndMs: window.endMs,
          overlay: doorGeometry && createDoorwayClipOverlay(doorGeometry, entry.label),
          signal,
        });
        return {
          cameraId: entry.id,
          label: entry.label,
          viewSide: entry.metadata?.viewSide ?? "outside",
          doorNotes: entry.metadata?.doorNotes ?? "",
          doorGeometry,
          referenceImage: entry.metadata?.referenceImage ?? null,
          overlayMode,
          videoMp4,
        };
      }),
    );
    captured.length = 0;
    signal.throwIfAborted();

    const clips = settledClips.flatMap((clip) => (clip.status === "fulfilled" ? clip.value : []));
    if (clips.length === 0) {
      const failure = settledClips.find((clip) => clip.status === "rejected");
      throw failure?.reason instanceof Error
        ? failure.reason
        : new Error("All camera clip encodings failed.");
    }

    const decision = await countWindow(
      {
        clips,
        windowStartIso: new Date(window.startMs).toISOString(),
        windowEndIso: new Date(window.endMs).toISOString(),
        clipDurationSec: config.clipDurationSec,
        overlapSec: window.overlapSec,
        videoResolution: config.videoResolution,
        videoProcessing: config.videoProcessing,
        minEntryConfidence: config.minEntryConfidence,
      },
      signal,
    );
    return { cameraIds: clips.map((clip) => clip.cameraId), decision };
  }

  async complete(window: EntranceWindow, { cameraIds, decision }: EntranceAnalysis) {
    const patch: ScoredWindowPatch = {
      ...decision,
      cameraIds,
      status: "scored",
      errorMessage: decision.errorMessage ?? null,
      completedAt: new Date().toISOString(),
    };
    const record = this.#recordFor(window);
    if (this.options.persistWindow) {
      const saved = await this.options.persistWindow.complete(window.id, patch);
      if (!saved) return;
      if (saved.dailyTotal !== null) {
        this.notifyDailyEntryUpdated(record.storeDate, saved.dailyTotal);
      }
    }
    void this.refreshDailyTraffic(record.storeDate);
    this.#settle(window, { ...record, ...patch }, Boolean(decision.errorMessage));
  }

  async fail(window: EntranceWindow, error: unknown) {
    const patch: CountingWindowPatch = {
      status: "error",
      errorMessage: error instanceof Error ? error.message : "Window scoring failed.",
      completedAt: new Date().toISOString(),
    };
    await this.options.persistWindow?.update(window.id, patch).catch(() => {});
    this.#settle(window, { ...this.#recordFor(window), ...patch }, true);
  }

  async cancel(window: EntranceWindow) {
    await this.options.persistWindow?.update(window.id, {
      status: "error",
      errorMessage: "Counting stopped before scoring completed.",
      completedAt: new Date().toISOString(),
    });
  }

  notifyDailyEntryUpdated(date: string, entries: number) {
    if (this.#closed || date !== this.#currentStoreDate()) return;
    if (this.#todayStoreDate !== date) {
      this.#todayStoreDate = date;
      this.#todayTraffic = null;
      void this.refreshDailyTraffic(date);
    }
    this.#todayEntries = entries;
    this.options.onChange();
  }

  async refreshDailyTraffic(storeDate: string) {
    const persistence = this.options.persistWindow;
    if (!persistence || this.#closed || storeDate !== this.#todayStoreDate) return;
    const request = ++this.#trafficRequest;
    const traffic = await persistence.getDailyTraffic(storeDate).catch(() => null);
    if (traffic && request === this.#trafficRequest && !this.#closed) {
      this.#todayTraffic = traffic;
      this.options.onChange();
    }
  }

  async refreshToday() {
    if (!this.options.persistWindow || this.#closed) return;
    const storeDate = this.#currentStoreDate();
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
      this.options.onChange();
    }
    await traffic;
  }

  rollOverStoreDate() {
    if (this.#todayStoreDate && this.#todayStoreDate !== this.#currentStoreDate()) {
      void this.refreshToday();
    }
  }

  #currentStoreDate() {
    return formatStoreDate(new Date(), this.options.config().storeTimezone);
  }

  #recordFor(window: EntranceWindow) {
    return this.#records.get(window) ?? createWindowRecord(window, "scoring");
  }

  #settle(window: EntranceWindow, record: CountingWindowRecord, hasError: boolean) {
    if (window.signal.aborted || this.#closed) return;
    this.#setLatestWindow(record);
    this.#countError = hasError;
    this.options.onChange();
  }

  #setLatestWindow(record: CountingWindowRecord) {
    if (
      !this.#latestWindow ||
      Date.parse(record.windowEnd) >= Date.parse(this.#latestWindow.windowEnd)
    ) {
      this.#latestWindow = record;
    }
  }
}
