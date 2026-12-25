import type { TableCheck, TableDiaryStatus, ZoneReading } from "#shared/types/tables";
import { formatStoreDate } from "#server/utils/customer-entry-date";
import type {
  CameraRuntimeEntry,
  CapturedCameraFrames,
  CapturePlan,
  Monitor,
  MonitorWindow,
} from "#server/utils/monitor";
import type { TableReader } from "#server/utils/read-tables";
import { TableTimeline } from "#server/utils/table-timeline";

export interface TableMonitorConfig {
  checkIntervalSec: number;
  storeTimezone: string;
}

export interface TableCheckPersistence {
  save: (storeDate: string, check: TableCheck) => Promise<void>;
  /** The store day's checks, oldest first. */
  list: (storeDate: string) => Promise<TableCheck[]>;
}

interface TableMonitorOptions {
  cameras: ReadonlyMap<string, CameraRuntimeEntry>;
  config: () => TableMonitorConfig;
  reader: () => TableReader;
  persistence?: TableCheckPersistence;
  onChange: () => void;
}

interface TableAnalysis {
  readings: ZoneReading[];
  error: string | null;
}

type TableWindow = MonitorWindow<TableMonitorConfig>;

const DISCARD_MESSAGES = {
  skipped: "No live camera frame for the last check.",
  dropped: "Checks are taking longer than the interval, so one was skipped.",
} as const;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Table check failed.";
}

export class TableMonitor implements Monitor<TableMonitorConfig, TableAnalysis> {
  readonly type = "tables";
  #storeDate = "";
  #timeline = new TableTimeline();
  #error: string | null = null;

  constructor(private readonly options: TableMonitorOptions) {}

  isReady() {
    return Boolean(this.options.reader().readTables);
  }

  cameras() {
    return Array.from(this.options.cameras.values()).filter(
      (entry) => entry.metadata?.tableZones.length,
    );
  }

  config() {
    return this.options.config();
  }

  capturePlan(config: TableMonitorConfig): CapturePlan {
    return { kind: "still", intervalSec: config.checkIntervalSec };
  }

  status(now = Date.now()): TableDiaryStatus {
    const isToday = this.#storeDate === this.#storeDateAt(now);
    const timeline = isToday ? this.#timeline : new TableTimeline();
    return {
      zones: this.cameras().flatMap(({ id: cameraId, metadata }) =>
        metadata!.tableZones.map((zone) => {
          const reading = zone.kind === "table" ? timeline.table(zone.id, now) : null;
          return {
            ...zone,
            cameraId,
            state: reading?.state ?? null,
            since: reading?.since ?? null,
            sinceExact: reading?.sinceExact ?? false,
            people: zone.kind === "queue" ? timeline.queuePeople(now) : (reading?.people ?? null),
          };
        }),
      ),
      lastCheckAt: timeline.lastCheckAt,
      error: this.#error,
      stats: timeline.stats(),
    };
  }

  clearError() {
    this.#error = null;
  }

  /** Rebuilds today's states and statistics after a restart. */
  async restore() {
    await this.#openStoreDate(this.#storeDateAt(Date.now())).catch(() => {});
    this.options.onChange();
  }

  discard(_window: TableWindow, reason: "skipped" | "dropped") {
    this.#setError(DISCARD_MESSAGES[reason]);
  }

  async begin() {}

  async analyze({ signal }: TableWindow, captured: CapturedCameraFrames[]): Promise<TableAnalysis> {
    const { readTables } = this.options.reader();
    if (!readTables) throw new Error("Gemini API key is not configured.");

    const results = await Promise.allSettled(
      captured.map(({ entry, frames }) =>
        readTables(
          {
            cameraLabel: entry.label,
            frame: frames[0]!.data,
            referenceImage: entry.metadata?.tableReferenceImage ?? null,
            zones: entry.metadata?.tableZones ?? [],
          },
          signal,
        ),
      ),
    );
    const failures = results.flatMap((result, index) =>
      result.status === "rejected"
        ? `${captured[index]!.entry.label}: ${errorMessage(result.reason)}`
        : [],
    );
    if (failures.length === results.length) throw new Error(failures[0]);
    return {
      readings: results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
      error: failures[0] ?? null,
    };
  }

  async complete(window: TableWindow, { readings, error }: TableAnalysis) {
    const storeDate = formatStoreDate(new Date(window.endMs), window.config.storeTimezone);
    const check: TableCheck = { checkedAt: window.endMs, readings };
    // Load before saving; loading afterwards would apply this check twice.
    await this.#openStoreDate(storeDate);
    await this.options.persistence?.save(storeDate, check);
    if (this.#storeDate === storeDate) this.#timeline.apply(check);
    this.#setError(error);
  }

  async fail(_window: TableWindow, error: unknown) {
    this.#setError(errorMessage(error));
  }

  async cancel() {}

  #storeDateAt(ms: number) {
    return formatStoreDate(new Date(ms), this.options.config().storeTimezone);
  }

  async #openStoreDate(storeDate: string) {
    // A check that finishes after midnight must not bring back the previous day.
    const isSettled = () =>
      this.#storeDate === storeDate || this.#storeDateAt(Date.now()) !== storeDate;
    if (isSettled()) return;
    const checks = (await this.options.persistence?.list(storeDate)) ?? [];
    if (isSettled()) return;
    this.#storeDate = storeDate;
    this.#timeline = new TableTimeline(checks);
  }

  #setError(error: string | null) {
    this.#error = error;
    this.options.onChange();
  }
}
