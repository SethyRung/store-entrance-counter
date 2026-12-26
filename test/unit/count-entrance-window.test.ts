import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEntranceWindowCounter } from "#server/utils/count-entrance-window";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    decisions = { create: decide };
  },
}));

beforeEach(() => {
  decide.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

const baseInput = {
  windowStartIso: "2026-12-21T06:00:00.000Z",
  windowEndIso: "2026-12-21T06:00:08.000Z",
  clipDurationSec: 8,
  overlapSec: 1.5,
  videoResolution: "low" as const,
  videoProcessing: "auto" as const,
  clips: [
    {
      cameraId: "cam_outside",
      label: "Outside Front",
      viewSide: "outside" as const,
      doorNotes: "Glass entrance door",
      doorGeometry: {
        box: { x: 0.2, y: 0.2, width: 0.4, height: 0.5 },
        arrow: { fromX: 0.3, fromY: 0.65, toX: 0.3, toY: 0.35 },
      },
      referenceImage: "data:image/jpeg;base64,/9j/2Q==",
      overlayMode: "svg" as const,
      videoMp4: Buffer.from("outside-mp4"),
    },
    {
      cameraId: "cam_inside",
      label: "Inside Lobby",
      viewSide: "inside" as const,
      doorNotes: "Facing entrance from counter",
      doorGeometry: null,
      referenceImage: null,
      overlayMode: "none" as const,
      videoMp4: Buffer.from("inside-mp4"),
    },
  ],
};

const noExits = {
  has_exit: { type: "noul", noul: 0.05, confidence: 0.95 },
  exit_count: { type: "score", confidence: 0.9, probabilities: { "0": 0.9 } },
  exit_over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
};

it("returns undefined countWindow when Gemini API key is missing", () => {
  expect(createEntranceWindowCounter({}).countWindow).toBeUndefined();
  expect(createEntranceWindowCounter({ geminiApiKey: "   " }).countWindow).toBeUndefined();
});

it("sends synchronized multi-angle videos, reference image, and doorway metadata to Gemini Decisions", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_exit: { type: "noul", noul: 0.85, confidence: 0.85 },
      exit_count: { type: "score", confidence: 0.81, probabilities: { "1": 0.81, "2": 0.19 } },
      has_entry: { type: "noul", noul: 0.91, confidence: 0.91 },
      over_limit: { type: "noul", noul: 0.02, confidence: 0.98 },
      entry_count: {
        type: "score",
        confidence: 0.84,
        probabilities: { "1": 0.14, "2": 0.82, "3": 0.04 },
      },
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  const result = await countWindow!(baseInput);

  expect(result).toEqual({
    hasEntry: true,
    hasEntryConfidence: 0.91,
    entryCount: 2,
    entryCountConfidence: 0.84,
    exitCount: 1,
    exitCountConfidence: 0.81,
    exitOverLimit: false,
    overLimit: false,
    overLimitConfidence: 0.98,
    probabilities: { "1": 0.14, "2": 0.82, "3": 0.04 },
  });

  expect(decide).toHaveBeenCalledTimes(1);
  const requestBody = decide.mock.calls[0]?.[0];
  expect(requestBody.model).toBe("gemini-decision-2");
  expect(requestBody.input).toEqual([
    {
      type: "text",
      text: expect.stringContaining("exclude crossings completed there"),
    },
    {
      type: "text",
      text: expect.stringContaining(
        "Video overlay includes the green DOOR box and orange IN arrow.",
      ),
    },
    {
      type: "image",
      data: "/9j/2Q==",
      mime_type: "image/jpeg",
      resolution: "low",
    },
    {
      type: "video",
      data: Buffer.from("outside-mp4").toString("base64"),
      mime_type: "video/mp4",
      name: "cam_outside",
      resolution: "low",
      processing: "auto",
    },
    {
      type: "text",
      text: expect.stringContaining('Camera "Inside Lobby" (id: cam_inside), view side: inside.'),
    },
    {
      type: "video",
      data: Buffer.from("inside-mp4").toString("base64"),
      mime_type: "video/mp4",
      name: "cam_inside",
      resolution: "low",
      processing: "auto",
    },
  ]);
  expect(Object.keys(requestBody.questions)).toEqual([
    "has_entry",
    "entry_count",
    "over_limit",
    "has_exit",
    "exit_count",
    "exit_over_limit",
  ]);
  expect(requestBody.questions.entry_count.criteria).toHaveLength(31);
  expect(requestBody.questions.exit_count.criteria).toHaveLength(31);
});

it("explains a cropped video and excludes staff", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_entry: { type: "noul", noul: 0.05, confidence: 0.95 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      entry_count: { type: "score", confidence: 0.9, probabilities: { "0": 0.9 } },
    },
  });
  const [clip, uncropped] = baseInput.clips;
  const crop = { x: 0.6, y: 0.55, width: 0.4, height: 0.4 };
  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  await countWindow!({ ...baseInput, clips: [{ ...clip!, crop }, uncropped!] });

  const text = JSON.stringify(decide.mock.lastCall?.[0].input);
  expect(text).toContain("Staff are not customers");
  expect(text.match(/zoomed in on the doorway/g)).toHaveLength(1);
  expect(text).toContain("only the part [x=0.60, y=0.55, w=0.40, h=0.40]");
});

it("describes ellipse and polygon doorway areas to Gemini", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_entry: { type: "noul", noul: 0.05, confidence: 0.95 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      entry_count: { type: "score", confidence: 0.9, probabilities: { "0": 0.9 } },
    },
  });
  const [clip] = baseInput.clips;
  const points = [
    { x: 0.2, y: 0.2 },
    { x: 0.6, y: 0.2 },
    { x: 0.4, y: 0.7 },
  ];
  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  await countWindow!({
    ...baseInput,
    clips: [
      { ...clip!, doorGeometry: { ...clip!.doorGeometry!, shape: { type: "ellipse" } } },
      { ...clip!, doorGeometry: { ...clip!.doorGeometry!, shape: { type: "polygon", points } } },
      {
        ...clip!,
        doorGeometry: {
          box: clip!.doorGeometry!.box,
          inArea: { box: { x: 0.1, y: 0.7, width: 0.5, height: 0.2 }, shape: { type: "ellipse" } },
        },
      },
      {
        ...clip!,
        doorGeometry: {
          box: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 },
          shape: { type: "rectangle", axes: { ux: 0.1, uy: 0.1, vx: -0.1, vy: 0.1 } },
          inArea: {
            box: { x: 0.4, y: 0.2, width: 0.2, height: 0.6 },
            shape: { type: "ellipse", axes: { ux: 0, uy: 0.3, vx: -0.1, vy: 0 } },
          },
        },
      },
    ],
  });

  const text = JSON.stringify(decide.mock.lastCall?.[0].input);
  expect(text).toContain("ellipse inscribed in its box");
  expect(text).toContain("green DOOR ellipse");
  expect(text).toContain("polygon (0.20, 0.20), (0.60, 0.20), (0.40, 0.70)");
  expect(text).toContain("green DOOR polygon");
  expect(text).toContain("IN area box [x=0.10, y=0.70, w=0.50, h=0.20]");
  expect(text).toContain("green DOOR box and orange IN area ellipse");
  expect(text).toContain("polygon (0.50, 0.30), (0.70, 0.50), (0.50, 0.70), (0.30, 0.50)");
  expect(text).toContain("axes end at (0.50, 0.20), (0.60, 0.50), (0.50, 0.80), (0.40, 0.50)");
});

it("filters borderline entries below minEntryConfidence while preserving raw probabilities", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_exit: { type: "noul", noul: 0.6, confidence: 0.6 },
      exit_count: { type: "score", confidence: 0.9, probabilities: { "1": 0.9 } },
      has_entry: { type: "noul", noul: 0.61, confidence: 0.61 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      entry_count: {
        type: "score",
        confidence: 0.93,
        probabilities: { "0": 0.37, "1": 0.6 },
      },
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  expect(await countWindow!({ ...baseInput, minEntryConfidence: 0.7 })).toEqual({
    hasEntry: false,
    hasEntryConfidence: 0.61,
    entryCount: 0,
    entryCountConfidence: 0.93,
    exitCount: 0,
    exitCountConfidence: 0.9,
    exitOverLimit: false,
    overLimit: false,
    overLimitConfidence: 0.99,
    probabilities: { "0": 0.37, "1": 0.6 },
  });
});

it("accurately describes box-only fallback clips without claiming an IN arrow is on video", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_entry: { type: "noul", noul: 0.1, confidence: 0.9 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      entry_count: { type: "score", confidence: 0.92, probabilities: { "0": 0.95 } },
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  await countWindow!({
    ...baseInput,
    clips: [
      {
        ...baseInput.clips[0]!,
        overlayMode: "box_only",
      },
    ],
  });

  const requestBody = decide.mock.calls[0]?.[0];
  expect(requestBody.input[1]).toEqual({
    type: "text",
    text: expect.stringContaining("no arrow drawn on video"),
  });
});

it("handles over_limit windows without requiring entry_count", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...noExits,
      has_entry: { type: "noul", noul: 0.99, confidence: 0.99 },
      over_limit: { type: "noul", noul: 0.87, confidence: 0.87 },
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  expect(await countWindow!(baseInput)).toEqual({
    hasEntry: true,
    hasEntryConfidence: 0.99,
    entryCount: null,
    entryCountConfidence: null,
    exitCount: 0,
    exitCountConfidence: 0.9,
    exitOverLimit: false,
    overLimit: true,
    overLimitConfidence: 0.87,
    probabilities: null,
  });
});

it("keeps the walk-in count when walk-outs exceed the scoring limit", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      has_entry: { type: "noul", noul: 0.99, confidence: 0.99 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      entry_count: { type: "score", confidence: 0.9, probabilities: { "3": 0.9 } },
      has_exit: { type: "noul", noul: 0.99, confidence: 0.99 },
      exit_over_limit: { type: "noul", noul: 0.9, confidence: 0.9 },
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  expect(await countWindow!(baseInput)).toMatchObject({
    entryCount: 3,
    overLimit: false,
    exitCount: null,
    exitOverLimit: true,
  });
});

it.each(["has_exit", "exit_over_limit", "exit_count"])(
  "keeps a valid walk-in count when %s is missing",
  async (missingAnswer) => {
    decide.mockResolvedValueOnce({
      answers: {
        ...noExits,
        has_entry: { type: "noul", noul: 0.99, confidence: 0.99 },
        over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
        entry_count: { type: "score", confidence: 0.9, probabilities: { "3": 0.9 } },
        has_exit: { type: "noul", noul: 0.99, confidence: 0.99 },
        [missingAnswer]: undefined,
      },
    });

    const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
    expect(await countWindow!(baseInput)).toMatchObject({
      entryCount: 3,
      exitCount: null,
      errorMessage: "Gemini did not return a valid walk-out count.",
    });
  },
);

it("accepts no-crossing decisions without count scores", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      has_entry: { type: "noul", noul: 0.01, confidence: 0.99 },
      over_limit: { type: "noul", noul: 0.01, confidence: 0.99 },
      has_exit: noExits.has_exit,
      exit_over_limit: noExits.exit_over_limit,
    },
  });

  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });
  expect(await countWindow!(baseInput)).toMatchObject({
    entryCount: 0,
    exitCount: 0,
    entryCountConfidence: null,
    exitCountConfidence: null,
  });
});

it("surfaces safety blocks as 400 and invalid responses as 502", async () => {
  const { countWindow } = createEntranceWindowCounter({ geminiApiKey: "test-key" });

  decide.mockRejectedValueOnce({
    statusCode: 400,
    error: { error: { code: "safety", message: "Clip blocked." } },
  });
  await expect(countWindow!(baseInput)).rejects.toMatchObject({ statusCode: 400 });

  decide.mockResolvedValueOnce({ answers: {} });
  await expect(countWindow!(baseInput)).rejects.toMatchObject({ statusCode: 502 });
});
