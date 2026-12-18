import type {
  AnalyzeWindowResponse,
  CapturedFrame,
  DemoGroundTruth,
} from "../../shared/types/counter";
import { computeReviewReasons } from "../../shared/utils/decision-parser";

export function simulateDecisionFromFrames(
  frames: CapturedFrame[],
  motionScore: number,
  confidenceThreshold: number,
  windowStartSec: number,
  groundTruth?: DemoGroundTruth,
  options?: {
    reviewEnabled?: boolean;
    cameraIssueThreshold?: number | null;
    cameraIssueProb?: number;
  },
): AnalyzeWindowResponse {
  let entries = 0;
  let exits = 0;

  if (groundTruth) {
    entries = groundTruth.entries;
    exits = groundTruth.exits;
  } else if (motionScore >= 0.004) {
    const bucket = Math.floor(windowStartSec / 2);
    const seed = (bucket * 17 + frames.length * 13) % 10;
    if (seed <= 4) entries = 1;
    else if (seed <= 6) exits = 1;
    else if (seed === 7) entries = 2;
    else if (seed === 8) entries = 3;
    else {
      entries = 1;
      exits = 1;
    }
  }

  const isSurge = groundTruth?.surgeDetected || entries >= 3;
  const entryConfidence = entries === 0 ? 0.96 : isSurge ? 0.66 : 0.92;
  const exitConfidence = exits === 0 ? 0.97 : 0.91;
  const crowdSurgeProb = isSurge ? 0.84 : 0.07;
  const doorwayActivityProb = entries + exits > 0 || motionScore >= 0.004 ? 0.94 : 0.1;
  const cameraIssueProb = groundTruth?.cameraObstructed ? 0.86 : (options?.cameraIssueProb ?? 0.02);

  const reviewReasons = computeReviewReasons({
    entries,
    exits,
    entryConfidence,
    exitConfidence,
    cameraIssueProb,
    confidenceThreshold,
    reviewEnabled: options?.reviewEnabled,
    cameraIssueThreshold: options?.cameraIssueThreshold,
  });

  return {
    entries,
    exits,
    entryConfidence,
    exitConfidence,
    entryProbabilities: {
      "0": entries === 0 ? 0.96 : 0.02,
      "1": entries === 1 ? entryConfidence : 0.02,
      "2": entries === 2 ? entryConfidence : 0.01,
      "3": entries === 3 ? entryConfidence : 0.01,
      "4_plus": entries >= 4 ? entryConfidence : 0.0,
    },
    exitProbabilities: {
      "0": exits === 0 ? 0.97 : 0.02,
      "1": exits === 1 ? exitConfidence : 0.02,
      "2": exits === 2 ? exitConfidence : 0.01,
      "3": 0,
      "4_plus": 0,
    },
    doorwayActivityProb,
    crowdSurgeProb,
    cameraIssueProb,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    latencyMs: 38,
    inputTokens: 0,
    outputTokens: 0,
    model: "local-simulator",
    simulated: true,
  };
}
