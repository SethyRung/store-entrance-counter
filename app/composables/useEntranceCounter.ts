import type {
  AnalyzeWindowResponse,
  CapturedFrame,
  CrossingEvent,
  DemoGroundTruth,
  EngineMode,
  EntranceLineConfig,
  SessionSummary,
} from "~~/shared/types/counter";
import { simulateDecisionFromFrames } from "~/utils/local-simulator";

export interface AnalyzeWindowParams {
  frames: CapturedFrame[];
  thumbnailDataUrl?: string;
  motionScore: number;
  cameraIssueProb?: number;
  videoId: string;
  videoName: string;
  windowStartSec: number;
  windowEndSec: number;
  demoGroundTruth?: DemoGroundTruth;
}

const MAX_QUEUED_WINDOWS = 8;

export function useEntranceCounter() {
  const automation = useAutomationRules();
  const queueStore = useVideoQueue();

  const entranceConfig = useState<EntranceLineConfig>("entrance-config", () => ({
    orientation: "horizontal",
    position: 0.5,
    spanStart: 0.18,
    spanEnd: 0.82,
    insideSide: "top",
    burnOverlayOnFrames: true,
  }));

  const windowDurationSec = useState<number>("window-duration-sec", () => 2.0);
  const framesPerWindow = useState<number>("frames-per-window", () => 4);
  const motionGateEnabled = useState<boolean>("motion-gate-enabled", () => true);
  const motionThreshold = useState<number>("motion-threshold", () => 0.004);
  const engineMode = useState<EngineMode>("engine-mode", () => "gemini");
  const geminiConfigured = useState<boolean | null>("gemini-configured", () => null);

  const initialOccupancy = useState<number>("initial-occupancy", () => 0);
  const events = useState<CrossingEvent[]>("crossing-events", () => []);
  const windowsAnalyzed = useState<number>("windows-analyzed", () => 0);
  const windowsSkipped = useState<number>("windows-skipped", () => 0);
  const isAnalyzingWindow = useState<boolean>("is-analyzing-window", () => false);
  const lastMotionScore = useState<number>("last-motion-score", () => 0);
  const lastError = useState<string | null>("last-analysis-error", () => null);

  const pendingWindows = useState<AnalyzeWindowParams[]>("pending-analysis-windows", () => []);
  let activeDrainPromise: Promise<void> | null = null;

  const totalEntries = computed(() => events.value.reduce((sum, e) => sum + e.entries, 0));

  const totalExits = computed(() => events.value.reduce((sum, e) => sum + e.exits, 0));

  const liveOccupancy = computed(() =>
    Math.max(0, initialOccupancy.value + totalEntries.value - totalExits.value),
  );

  const peakOccupancy = computed(() => {
    let peak = initialOccupancy.value;
    for (const e of events.value) {
      if (e.occupancyAfter > peak) peak = e.occupancyAfter;
    }
    return peak;
  });

  const avgLatencyMs = computed(() => {
    const measured = events.value.filter((e) => e.latencyMs > 0);
    if (measured.length === 0) return 0;
    return Math.round(measured.reduce((s, e) => s + e.latencyMs, 0) / measured.length);
  });

  const avgConfidence = computed(() => {
    if (events.value.length === 0) return 0;
    const sum = events.value.reduce((s, e) => s + (e.entryConfidence + e.exitConfidence) / 2, 0);
    return sum / events.value.length;
  });

  const totalInputTokens = computed(() => events.value.reduce((s, e) => s + e.inputTokens, 0));

  const pendingReviewCount = computed(
    () => events.value.filter((e) => e.needsReview && e.reviewStatus === "pending").length,
  );

  const checkHealth = async () => {
    try {
      const res = await $fetch<{ ok: boolean; geminiConfigured: boolean }>("/api/health");
      geminiConfigured.value = res.geminiConfigured;
      if (!res.geminiConfigured && engineMode.value === "gemini") {
        engineMode.value = "simulator";
      }
    } catch {
      geminiConfigured.value = false;
      if (engineMode.value === "gemini") {
        engineMode.value = "simulator";
      }
    }
  };

  const recomputeOccupancies = (orderedOldestFirst: CrossingEvent[]): CrossingEvent[] => {
    let occ = initialOccupancy.value;
    return orderedOldestFirst.map((ev) => {
      occ = Math.max(0, occ + ev.entries - ev.exits);
      return { ...ev, occupancyAfter: occ };
    });
  };

  const runWindowAnalysis = async (params: AnalyzeWindowParams) => {
    lastMotionScore.value = params.motionScore;

    const hasDemoSignal = Boolean(
      params.demoGroundTruth &&
      (params.demoGroundTruth.entries > 0 ||
        params.demoGroundTruth.exits > 0 ||
        params.demoGroundTruth.cameraObstructed),
    );
    const hasObstructionSignal = (params.cameraIssueProb ?? 0) >= 0.5;

    if (
      motionGateEnabled.value &&
      params.motionScore < motionThreshold.value &&
      !hasDemoSignal &&
      !hasObstructionSignal
    ) {
      windowsSkipped.value += 1;
      return;
    }

    lastError.value = null;

    const reviewEnabled = automation.isRuleEnabled("low_confidence_review");
    const confidenceThreshold = automation.getRuleThreshold("low_confidence_review", 0.7);
    const cameraIssueThreshold = automation.isRuleEnabled("camera_issue")
      ? automation.getRuleThreshold("camera_issue", 0.6)
      : null;

    try {
      let result: AnalyzeWindowResponse;

      if (engineMode.value === "simulator") {
        result = simulateDecisionFromFrames(
          params.frames,
          params.motionScore,
          confidenceThreshold,
          params.windowStartSec,
          params.demoGroundTruth,
          {
            reviewEnabled,
            cameraIssueThreshold,
            cameraIssueProb: params.cameraIssueProb,
          },
        );
      } else {
        result = await $fetch<AnalyzeWindowResponse>("/api/decisions/analyze", {
          method: "POST",
          body: {
            frames: params.frames,
            windowStartSec: params.windowStartSec,
            windowEndSec: params.windowEndSec,
            entranceConfig: entranceConfig.value,
            currentOccupancy: liveOccupancy.value,
            confidenceThreshold,
            reviewEnabled,
            cameraIssueThreshold,
          },
        });
      }

      windowsAnalyzed.value += 1;

      const nextOccupancy = Math.max(0, liveOccupancy.value + result.entries - result.exits);

      const newEvent: CrossingEvent = {
        id: `evt_${crypto.randomUUID().slice(0, 8)}`,
        videoId: params.videoId,
        videoName: params.videoName,
        windowStartSec: params.windowStartSec,
        windowEndSec: params.windowEndSec,
        capturedAt: new Date().toISOString(),
        entries: result.entries,
        exits: result.exits,
        occupancyAfter: nextOccupancy,
        entryConfidence: result.entryConfidence,
        exitConfidence: result.exitConfidence,
        doorwayActivityProb: result.doorwayActivityProb,
        crowdSurgeProb: result.crowdSurgeProb,
        cameraIssueProb: result.cameraIssueProb,
        needsReview: result.needsReview,
        reviewReasons: result.reviewReasons,
        reviewStatus: result.needsReview ? "pending" : "auto",
        thumbnailDataUrl: params.thumbnailDataUrl,
        latencyMs: result.latencyMs,
        inputTokens: result.inputTokens,
        model: result.model,
      };

      // Keep events newest-first in UI, limit thumbnails retained to 60 recent events to bound memory.
      const trimmed = events.value.map((e, idx) =>
        idx >= 59 && e.thumbnailDataUrl ? { ...e, thumbnailDataUrl: undefined } : e,
      );
      events.value = [newEvent, ...trimmed];

      if (result.entries > 0 || result.exits > 0) {
        queueStore.recordVideoDelta(params.videoId, result.entries, result.exits);
      }

      await automation.processEvent(newEvent, nextOccupancy, params.videoName);
    } catch (err: any) {
      lastError.value =
        err?.data?.statusMessage || err?.statusMessage || err?.message || "Window analysis failed.";
    }
  };

  const drainQueue = () => {
    if (activeDrainPromise) return activeDrainPromise;

    activeDrainPromise = (async () => {
      isAnalyzingWindow.value = true;
      try {
        while (pendingWindows.value.length > 0) {
          const next = pendingWindows.value[0]!;
          pendingWindows.value = pendingWindows.value.slice(1);
          await runWindowAnalysis(next);
        }
      } finally {
        isAnalyzingWindow.value = false;
        activeDrainPromise = null;
      }
    })();

    return activeDrainPromise;
  };

  const analyzeFrameWindow = async (params: AnalyzeWindowParams) => {
    if (params.frames.length < 2) return;

    if (pendingWindows.value.length >= MAX_QUEUED_WINDOWS) {
      const tail = pendingWindows.value[pendingWindows.value.length - 1]!;
      const mergedGroundTruth: DemoGroundTruth | undefined =
        tail.demoGroundTruth || params.demoGroundTruth
          ? {
              entries:
                (tail.demoGroundTruth?.entries ?? 0) + (params.demoGroundTruth?.entries ?? 0),
              exits: (tail.demoGroundTruth?.exits ?? 0) + (params.demoGroundTruth?.exits ?? 0),
              surgeDetected: Boolean(
                tail.demoGroundTruth?.surgeDetected || params.demoGroundTruth?.surgeDetected,
              ),
              cameraObstructed: Boolean(
                tail.demoGroundTruth?.cameraObstructed || params.demoGroundTruth?.cameraObstructed,
              ),
            }
          : undefined;
      pendingWindows.value = [
        ...pendingWindows.value.slice(0, -1),
        {
          ...params,
          windowStartSec: tail.windowStartSec,
          motionScore: Math.max(tail.motionScore, params.motionScore),
          cameraIssueProb: Math.max(tail.cameraIssueProb ?? 0, params.cameraIssueProb ?? 0),
          demoGroundTruth: mergedGroundTruth,
        },
      ];
    } else {
      pendingWindows.value = [...pendingWindows.value, params];
    }

    await drainQueue();
  };

  const flushPendingWindows = async () => {
    if (activeDrainPromise) {
      await activeDrainPromise;
    }
  };

  const approveEvent = (id: string) => {
    events.value = events.value.map((e) => (e.id === id ? { ...e, reviewStatus: "approved" } : e));
  };

  const adjustEvent = (id: string, entries: number, exits: number) => {
    const oldestFirst = [...events.value].reverse().map((e) =>
      e.id === id
        ? {
            ...e,
            entries: Math.max(0, Math.floor(entries)),
            exits: Math.max(0, Math.floor(exits)),
            reviewStatus: "adjusted" as const,
          }
        : e,
    );
    events.value = recomputeOccupancies(oldestFirst).reverse();
  };

  const buildSummary = (videoName: string, subsetEvents?: CrossingEvent[]): SessionSummary => {
    const list = subsetEvents ?? events.value;
    const entries = list.reduce((sum, e) => sum + e.entries, 0);
    const exits = list.reduce((sum, e) => sum + e.exits, 0);
    const measured = list.filter((e) => e.latencyMs > 0);
    const avgLatency =
      measured.length > 0
        ? Math.round(measured.reduce((s, e) => s + e.latencyMs, 0) / measured.length)
        : 0;
    const avgConf =
      list.length > 0
        ? list.reduce((s, e) => s + (e.entryConfidence + e.exitConfidence) / 2, 0) / list.length
        : 0;
    const peak = list.reduce((max, e) => Math.max(max, e.occupancyAfter), initialOccupancy.value);

    return {
      videoName,
      totalEntries: entries,
      totalExits: exits,
      liveOccupancy: subsetEvents
        ? (list[0]?.occupancyAfter ?? liveOccupancy.value)
        : liveOccupancy.value,
      peakOccupancy: peak,
      windowsAnalyzed: subsetEvents ? list.length : windowsAnalyzed.value,
      windowsSkipped: subsetEvents ? 0 : windowsSkipped.value,
      avgLatencyMs: avgLatency,
      avgConfidence: avgConf,
      totalInputTokens: list.reduce((s, e) => s + e.inputTokens, 0),
      exportedAt: new Date().toISOString(),
    };
  };

  const resetSession = () => {
    pendingWindows.value = [];
    events.value = [];
    windowsAnalyzed.value = 0;
    windowsSkipped.value = 0;
    lastMotionScore.value = 0;
    lastError.value = null;
  };

  return {
    entranceConfig,
    windowDurationSec,
    framesPerWindow,
    motionGateEnabled,
    motionThreshold,
    engineMode,
    geminiConfigured,
    initialOccupancy,
    events,
    windowsAnalyzed,
    windowsSkipped,
    isAnalyzingWindow,
    lastMotionScore,
    lastError,
    totalEntries,
    totalExits,
    liveOccupancy,
    peakOccupancy,
    avgLatencyMs,
    avgConfidence,
    totalInputTokens,
    pendingReviewCount,
    checkHealth,
    analyzeFrameWindow,
    flushPendingWindows,
    approveEvent,
    adjustEvent,
    buildSummary,
    resetSession,
  };
}
