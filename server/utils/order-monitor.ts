import type { CountingConfigSummary } from "#shared/types/counter";
import type { encodeAnnotatedClip } from "#server/utils/clip-encoder";
import type { OrderCount, OrderCounter } from "#server/utils/count-orders";
import { formatStoreDate } from "#server/utils/customer-entry-date";
import type { OrderCheck } from "#server/utils/daily-traffic";
import type {
  CameraRuntimeEntry,
  CapturedCameraFrames,
  CapturePlan,
  Monitor,
  MonitorWindow,
} from "#server/utils/monitor";
import { encodeWindowClips } from "#server/utils/window-clips";

type OrderWindow = MonitorWindow<CountingConfigSummary>;

interface OrderMonitorOptions {
  cameras: ReadonlyMap<string, CameraRuntimeEntry>;
  config: () => CountingConfigSummary;
  counter: () => OrderCounter;
  encodeClip: typeof encodeAnnotatedClip;
  save?: (storeDate: string, check: OrderCheck) => Promise<void>;
  onSaved: (storeDate: string) => void;
  onChange: () => void;
}

/** Counts orders at the counter, to check the entrance count against. */
export class OrderMonitor implements Monitor<CountingConfigSummary, OrderCount> {
  readonly type = "orders";
  #error: string | null = null;

  constructor(private readonly options: OrderMonitorOptions) {}

  get error() {
    return this.#error;
  }

  isReady() {
    return Boolean(this.options.counter().countOrders);
  }

  cameras() {
    return Array.from(this.options.cameras.values()).filter((entry) => entry.metadata?.counterArea);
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

  clearError() {
    this.#error = null;
  }

  discard(_window: OrderWindow, reason: "skipped" | "dropped") {
    this.#setError(
      reason === "skipped"
        ? "No live picture of the counter for the last clip."
        : "Counting orders takes longer than the clips, so one was skipped.",
    );
  }

  async begin() {}

  async analyze(window: OrderWindow, captured: CapturedCameraFrames[]): Promise<OrderCount> {
    const { config, overlapSec, signal } = window;
    const { countOrders } = this.options.counter();
    if (!countOrders) throw new Error("Gemini API key is not configured.");
    const clips = await encodeWindowClips(
      window,
      captured,
      this.options.encodeClip,
      "COUNTER",
      ({ metadata }) => metadata?.counterArea,
    );
    return countOrders(
      {
        clips,
        clipDurationSec: config.clipDurationSec,
        overlapSec,
        videoResolution: config.videoResolution,
        videoProcessing: config.videoProcessing,
        minConfidence: config.minEntryConfidence,
      },
      signal,
    );
  }

  async complete({ startMs, endMs, config }: OrderWindow, count: OrderCount) {
    const storeDate = formatStoreDate(new Date(endMs), config.storeTimezone);
    await this.options.save?.(storeDate, { startMs, endMs, ...count });
    this.#setError(null);
    this.options.onSaved(storeDate);
  }

  async fail(_window: OrderWindow, error: unknown) {
    this.#setError(error instanceof Error ? error.message : "Orders could not be counted.");
  }

  async cancel() {}

  #setError(error: string | null) {
    this.#error = error;
    this.options.onChange();
  }
}
