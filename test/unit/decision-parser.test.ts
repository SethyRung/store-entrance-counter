import { describe, expect, it } from "vitest";
import type { AutomationRule, CrossingEvent, EntranceLineConfig } from "../../shared/types/counter";
import { evaluateAutomations } from "../../shared/utils/automation-engine";
import {
  buildEntranceDecisionQuestions,
  computeReviewReasons,
  parseCountChoice,
  parseDecisionAnswers,
} from "../../shared/utils/decision-parser";
import { getOutsideSide } from "../../shared/utils/entrance-geometry";
import { buildEventsCsv, formatTimestamp } from "../../shared/utils/export";
import { simulateDecisionFromFrames } from "../../app/utils/local-simulator";

const defaultLine: EntranceLineConfig = {
  orientation: "horizontal",
  position: 0.5,
  spanStart: 0.15,
  spanEnd: 0.85,
  insideSide: "top",
  burnOverlayOnFrames: true,
};

describe("entrance-geometry", () => {
  it("maps each inside side to its opposite outside side", () => {
    expect(getOutsideSide("top")).toBe("bottom");
    expect(getOutsideSide("bottom")).toBe("top");
    expect(getOutsideSide("left")).toBe("right");
    expect(getOutsideSide("right")).toBe("left");
  });
});

describe("decision-parser", () => {
  it("builds valid gemini-decision-2 questions", () => {
    const questions = buildEntranceDecisionQuestions(defaultLine);
    expect(questions.entries_count.type).toBe("choice");
    expect(Object.keys(questions.entries_count.criteria)).toEqual(["0", "1", "2", "3", "4_plus"]);
    expect(questions.exits_count.type).toBe("choice");
    expect(questions.doorway_activity.type).toBe("noul");
    expect(questions.crowd_surge.type).toBe("noul");
    expect(questions.camera_issue.type).toBe("noul");
  });

  it("maps choice ids including 4_plus", () => {
    expect(parseCountChoice("0")).toBe(0);
    expect(parseCountChoice("2")).toBe(2);
    expect(parseCountChoice("4_plus")).toBe(4);
    expect(parseCountChoice(undefined)).toBe(0);
  });

  it("parses normal crossings without review flags", () => {
    const parsed = parseDecisionAnswers(
      {
        entries_count: {
          type: "choice",
          choice: "2",
          confidence: 0.92,
          probabilities: { "0": 0.01, "1": 0.05, "2": 0.92, "3": 0.02, "4_plus": 0 },
        },
        exits_count: {
          type: "choice",
          choice: "1",
          confidence: 0.88,
          probabilities: { "0": 0.08, "1": 0.88, "2": 0.04, "3": 0, "4_plus": 0 },
        },
        doorway_activity: { type: "noul", noul: 0.96, confidence: 0.96 },
        crowd_surge: { type: "noul", noul: 0.12, confidence: 0.88 },
        camera_issue: { type: "noul", noul: 0.04, confidence: 0.96 },
      },
      0.7,
      { latencyMs: 142.4, inputTokens: 1200, outputTokens: 0, model: "gemini-decision-2" },
    );

    expect(parsed.entries).toBe(2);
    expect(parsed.exits).toBe(1);
    expect(parsed.needsReview).toBe(false);
    expect(parsed.reviewReasons).toEqual([]);
    expect(parsed.latencyMs).toBe(142);
    expect(parsed.outputTokens).toBe(0);
  });

  it("flags low confidence and camera obstruction for review", () => {
    const parsed = parseDecisionAnswers(
      {
        entries_count: { type: "choice", choice: "4_plus", confidence: 0.52, probabilities: {} },
        exits_count: { type: "choice", choice: "0", confidence: 0.95, probabilities: {} },
        doorway_activity: { type: "noul", noul: 0.8, confidence: 0.8 },
        crowd_surge: { type: "noul", noul: 0.85, confidence: 0.85 },
        camera_issue: { type: "noul", noul: 0.65, confidence: 0.65 },
      },
      0.7,
      { latencyMs: 160, inputTokens: 1100, outputTokens: 0, model: "gemini-decision-2" },
    );

    expect(parsed.entries).toBe(4);
    expect(parsed.needsReview).toBe(true);
    expect(parsed.reviewReasons.length).toBe(2);
  });

  it("suppresses review flags when reviewEnabled is false", () => {
    const parsed = parseDecisionAnswers(
      {
        entries_count: { type: "choice", choice: "2", confidence: 0.35, probabilities: {} },
        exits_count: { type: "choice", choice: "1", confidence: 0.4, probabilities: {} },
        camera_issue: { type: "noul", noul: 0.9, confidence: 0.9 },
      },
      0.7,
      { latencyMs: 100, inputTokens: 500, outputTokens: 0, model: "gemini-decision-2" },
      { reviewEnabled: false, cameraIssueThreshold: 0.6 },
    );

    expect(parsed.needsReview).toBe(false);
    expect(parsed.reviewReasons).toEqual([]);
  });

  it("respects custom cameraIssueThreshold in computeReviewReasons", () => {
    const base = {
      entries: 1,
      exits: 0,
      entryConfidence: 0.95,
      exitConfidence: 0.95,
      cameraIssueProb: 0.55,
      confidenceThreshold: 0.7,
    };

    expect(computeReviewReasons({ ...base, cameraIssueThreshold: 0.6 })).toEqual([]);
    expect(computeReviewReasons({ ...base, cameraIssueThreshold: 0.5 })).toHaveLength(1);
    expect(
      computeReviewReasons({ ...base, cameraIssueProb: 0.9, cameraIssueThreshold: null }),
    ).toEqual([]);
  });
});

describe("local-simulator", () => {
  it("reports high cameraIssueProb when demo ground truth is obstructed or frame score is high", () => {
    const frames = [
      { timestampSec: 0, dataBase64: "AAAAAAAAAAAAAAAA", mimeType: "image/jpeg" as const },
      { timestampSec: 1, dataBase64: "AAAAAAAAAAAAAAAA", mimeType: "image/jpeg" as const },
    ];

    const fromDemo = simulateDecisionFromFrames(frames, 0.01, 0.7, 16, {
      entries: 0,
      exits: 0,
      surgeDetected: false,
      cameraObstructed: true,
    });
    expect(fromDemo.cameraIssueProb).toBeGreaterThanOrEqual(0.8);
    expect(fromDemo.needsReview).toBe(true);

    const fromFrameScore = simulateDecisionFromFrames(frames, 0.01, 0.7, 16, undefined, {
      cameraIssueProb: 0.84,
      cameraIssueThreshold: 0.6,
    });
    expect(fromFrameScore.cameraIssueProb).toBeGreaterThanOrEqual(0.8);
    expect(fromFrameScore.needsReview).toBe(true);
  });
});

describe("evaluateAutomations", () => {
  const sampleEvent: CrossingEvent = {
    id: "evt_1",
    videoName: 'door, "north".mp4',
    windowStartSec: 10,
    windowEndSec: 12,
    capturedAt: "2026-12-18T03:00:00.000Z",
    entries: 3,
    exits: 0,
    occupancyAfter: 12,
    entryConfidence: 0.61,
    exitConfidence: 0.95,
    doorwayActivityProb: 0.95,
    crowdSurgeProb: 0.85,
    cameraIssueProb: 0.72,
    needsReview: true,
    reviewReasons: ["Low entry confidence (61% < 70%)"],
    reviewStatus: "pending",
    latencyMs: 150,
    inputTokens: 1200,
    model: "gemini-decision-2",
  };

  const rules: AutomationRule[] = [
    {
      id: "high_occupancy",
      name: "Occupancy Limit",
      description: "",
      enabled: true,
      threshold: 10,
      cooldownSec: 20,
      sendWebhook: true,
    },
    {
      id: "entry_surge",
      name: "Crowd Surge",
      description: "",
      enabled: false,
      threshold: 0.7,
      cooldownSec: 15,
      sendWebhook: true,
    },
    {
      id: "camera_issue",
      name: "Camera Issue",
      description: "",
      enabled: true,
      threshold: 0.6,
      cooldownSec: 30,
      sendWebhook: true,
    },
    {
      id: "low_confidence_review",
      name: "Review Flag",
      description: "",
      enabled: true,
      threshold: 0.7,
      cooldownSec: 0,
      sendWebhook: false,
    },
  ];

  it("triggers enabled rules and respects cooldowns and disabled flags", () => {
    const first = evaluateAutomations({
      rules,
      event: sampleEvent,
      liveOccupancy: 12,
      lastTriggeredAtByRule: { camera_issue: 95_000 },
      nowMs: 100_000,
    });

    const ids = first.map((t) => t.ruleId);
    expect(ids).toContain("high_occupancy");
    expect(ids).toContain("low_confidence_review");
    expect(ids).not.toContain("entry_surge");
    expect(ids).not.toContain("camera_issue");
  });
});

describe("export helpers", () => {
  it("formats timestamps and escapes CSV cells properly", () => {
    expect(formatTimestamp(65)).toBe("01:05");
    const csv = buildEventsCsv([
      {
        id: "evt_1",
        videoName: 'cam, "front".mp4',
        windowStartSec: 0,
        windowEndSec: 2,
        capturedAt: "2026-12-18T03:00:00.000Z",
        entries: 1,
        exits: 0,
        occupancyAfter: 1,
        entryConfidence: 0.9,
        exitConfidence: 0.95,
        doorwayActivityProb: 0.9,
        crowdSurgeProb: 0.05,
        cameraIssueProb: 0.01,
        needsReview: false,
        reviewReasons: [],
        reviewStatus: "auto",
        latencyMs: 120,
        inputTokens: 900,
        model: "gemini-decision-2",
      },
    ]);
    expect(csv).toContain('"cam, ""front"".mp4"');
    expect(csv.split("\n")).toHaveLength(2);
  });
});
