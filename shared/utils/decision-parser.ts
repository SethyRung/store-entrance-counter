import type {
  AnalyzeWindowRequest,
  AnalyzeWindowResponse,
  EntranceLineConfig,
} from "../types/counter";
import { getOutsideSide } from "./entrance-geometry";

const COUNT_CHOICES = {
  "0": "0 people crossed in this direction during the frame sequence.",
  "1": "1 person crossed completely across the entrance line in this direction.",
  "2": "2 people crossed across the entrance line in this direction.",
  "3": "3 people crossed across the entrance line in this direction.",
  "4_plus": "4 or more people crossed across the entrance line in this direction.",
} as const;

export function buildEntranceContextText(req: AnalyzeWindowRequest): string {
  const { entranceConfig, frames, windowStartSec, windowEndSec, currentOccupancy } = req;
  const outsideSide = getOutsideSide(entranceConfig.insideSide);
  const posPct = Math.round(entranceConfig.position * 100);
  const spanStartPct = Math.round(entranceConfig.spanStart * 100);
  const spanEndPct = Math.round(entranceConfig.spanEnd * 100);
  const frameTimestamps = frames
    .map((f, idx) => `#${idx + 1}@${f.timestampSec.toFixed(1)}s`)
    .join(", ");

  const lineSummary =
    entranceConfig.orientation === "horizontal"
      ? `Horizontal entrance line at y=${posPct}% spanning x=${spanStartPct}%..${spanEndPct}%.`
      : `Vertical entrance line at x=${posPct}% spanning y=${spanStartPct}%..${spanEndPct}%.`;

  return [
    `Store entrance CCTV sequence (${frames.length} chronological frames from ${windowStartSec.toFixed(1)}s to ${windowEndSec.toFixed(1)}s: ${frameTimestamps}).`,
    lineSummary,
    `Store INSIDE is the ${entranceConfig.insideSide} side; street/OUTSIDE is the ${outsideSide} side.`,
    entranceConfig.burnOverlayOnFrames
      ? "The entrance line and INSIDE/OUTSIDE labels are drawn directly on each frame."
      : "Evaluate crossings relative to the specified normalized coordinates.",
    `Current store occupancy before this window: ${currentOccupancy}.`,
    "Count only distinct people whose body/feet move across the doorway threshold between earlier and later frames. Ignore people standing still, staff remaining inside, or pedestrians passing outside without crossing.",
  ].join(" ");
}

export function buildEntranceDecisionQuestions(entranceConfig: EntranceLineConfig) {
  const outsideSide = getOutsideSide(entranceConfig.insideSide);
  const insideSide = entranceConfig.insideSide;

  return {
    entries_count: {
      type: "choice" as const,
      instructions: `How many people ENTERED the store by crossing the entrance line from OUTSIDE (${outsideSide}) into INSIDE (${insideSide}) across these ordered CCTV frames?`,
      criteria: { ...COUNT_CHOICES },
    },
    exits_count: {
      type: "choice" as const,
      instructions: `How many people EXITED the store by crossing the entrance line from INSIDE (${insideSide}) out to OUTSIDE (${outsideSide}) across these ordered CCTV frames?`,
      criteria: { ...COUNT_CHOICES },
    },
    doorway_activity: {
      type: "noul" as const,
      instructions:
        "Is at least one person actively moving through or standing in the doorway threshold?",
      criteria: {
        true_description: "One or more people are inside or crossing the entrance threshold.",
        false_description: "The doorway threshold is empty or shows no pedestrian movement.",
      },
    },
    crowd_surge: {
      type: "noul" as const,
      instructions:
        "Are 3 or more people crowding or entering the doorway simultaneously in this window?",
      criteria: {
        true_description:
          "A group or rush of 3+ people is entering or queuing tightly in the doorway.",
        false_description: "Fewer than 3 people are in the doorway at once.",
      },
    },
    camera_issue: {
      type: "noul" as const,
      instructions:
        "Is the entrance camera view obstructed, severely blurred, pitch dark, or too ambiguous to count reliably?",
      criteria: {
        true_description:
          "Blocked lens, extreme glare/darkness, severe motion blur, or doorway not visible.",
        false_description: "Doorway is visible enough to observe pedestrians.",
      },
    },
  };
}

export function parseCountChoice(choice: string | undefined): number {
  switch (choice) {
    case "1":
      return 1;
    case "2":
      return 2;
    case "3":
      return 3;
    case "4_plus":
      return 4;
    default:
      return 0;
  }
}

export function computeReviewReasons(params: {
  entries: number;
  exits: number;
  entryConfidence: number;
  exitConfidence: number;
  cameraIssueProb: number;
  confidenceThreshold: number;
  reviewEnabled?: boolean;
  cameraIssueThreshold?: number | null;
}): string[] {
  if (params.reviewEnabled === false) return [];

  const reasons: string[] = [];
  if (
    params.cameraIssueThreshold !== null &&
    params.cameraIssueProb >= (params.cameraIssueThreshold ?? 0.6)
  ) {
    reasons.push(`Camera visibility issue (${Math.round(params.cameraIssueProb * 100)}%)`);
  }
  if (params.entries > 0 && params.entryConfidence < params.confidenceThreshold) {
    reasons.push(
      `Low entry confidence (${Math.round(params.entryConfidence * 100)}% < ${Math.round(params.confidenceThreshold * 100)}%)`,
    );
  }
  if (params.exits > 0 && params.exitConfidence < params.confidenceThreshold) {
    reasons.push(
      `Low exit confidence (${Math.round(params.exitConfidence * 100)}% < ${Math.round(params.confidenceThreshold * 100)}%)`,
    );
  }
  return reasons;
}

export function parseDecisionAnswers(
  answers: Record<string, any> | undefined,
  confidenceThreshold: number,
  meta: {
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    model: string;
    simulated?: boolean;
  },
  options?: {
    reviewEnabled?: boolean;
    cameraIssueThreshold?: number | null;
  },
): AnalyzeWindowResponse {
  const entriesAns = answers?.entries_count;
  const exitsAns = answers?.exits_count;
  const activityAns = answers?.doorway_activity;
  const surgeAns = answers?.crowd_surge;
  const cameraAns = answers?.camera_issue;

  const entries = parseCountChoice(entriesAns?.choice);
  const exits = parseCountChoice(exitsAns?.choice);
  const entryConfidence = typeof entriesAns?.confidence === "number" ? entriesAns.confidence : 0;
  const exitConfidence = typeof exitsAns?.confidence === "number" ? exitsAns.confidence : 0;
  const entryProbabilities: Record<string, number> = entriesAns?.probabilities ?? {};
  const exitProbabilities: Record<string, number> = exitsAns?.probabilities ?? {};
  const doorwayActivityProb = typeof activityAns?.noul === "number" ? activityAns.noul : 0;
  const crowdSurgeProb = typeof surgeAns?.noul === "number" ? surgeAns.noul : 0;
  const cameraIssueProb = typeof cameraAns?.noul === "number" ? cameraAns.noul : 0;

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
    entryProbabilities,
    exitProbabilities,
    doorwayActivityProb,
    crowdSurgeProb,
    cameraIssueProb,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    latencyMs: Math.round(meta.latencyMs),
    inputTokens: meta.inputTokens,
    outputTokens: meta.outputTokens,
    model: meta.model,
    simulated: meta.simulated,
  };
}
