import { GoogleGenAI } from "@google/genai";
import type { Decisions } from "@google/genai";
import { createError } from "h3";
import type {
  CameraViewSide,
  DoorwayGeometry,
  VideoProcessingMode,
  VideoResolution,
} from "#shared/types/counter";
import type { FrameArea } from "#shared/types/frame-shape";
import { DEFAULT_COUNTING_CONFIG, MAX_ENTRANCE_WINDOW_COUNT } from "#shared/utils/settings";
import type { ClipOverlayMode } from "#server/utils/clip-encoder";
import {
  createScoreAnswerSchema,
  noulAnswerSchema,
  pickArgmaxScore,
  throwGeminiDecisionError,
} from "#server/utils/decision-answers";

const CUSTOMER_CRITERIA = Array.from({ length: MAX_ENTRANCE_WINDOW_COUNT + 1 }, (_, count) =>
  count === 1 ? "1 customer" : `${count} customers`,
);

const crossingScoreSchema = createScoreAnswerSchema(CUSTOMER_CRITERIA.length);

export interface EntranceClipInput {
  cameraId: string;
  label: string;
  viewSide: CameraViewSide;
  doorNotes: string;
  doorGeometry?: DoorwayGeometry | null;
  referenceImage?: string | null;
  overlayMode?: ClipOverlayMode;
  videoMp4: Buffer;
}

export interface EntranceWindowDecisionInput {
  clips: readonly EntranceClipInput[];
  windowStartIso: string;
  windowEndIso: string;
  clipDurationSec: number;
  overlapSec: number;
  videoResolution: VideoResolution;
  videoProcessing: VideoProcessingMode;
  minEntryConfidence?: number;
}

export interface EntranceWindowDecisionResult {
  hasEntry: boolean | null;
  hasEntryConfidence: number | null;
  entryCount: number | null;
  entryCountConfidence: number | null;
  exitCount: number | null;
  exitCountConfidence: number | null;
  exitOverLimit: boolean | null;
  overLimit: boolean | null;
  overLimitConfidence: number | null;
  probabilities: Record<string, number> | null;
  errorMessage?: string;
}

export interface EntranceWindowCounter {
  countWindow?: (
    input: EntranceWindowDecisionInput,
    signal?: AbortSignal,
  ) => Promise<EntranceWindowDecisionResult>;
}

export function createEntranceWindowCounter(config: {
  geminiApiKey?: string;
}): EntranceWindowCounter {
  const key = config.geminiApiKey?.trim();
  return {
    countWindow: key ? (input, signal) => countEntranceWindow(input, key, signal) : undefined,
  };
}

function stripJpegDataUrl(dataUrl?: string | null): string | null {
  if (!dataUrl) return null;
  const prefix = "data:image/jpeg;base64,";
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null;
}

function formatBox({ box }: FrameArea): string {
  return `[x=${box.x.toFixed(2)}, y=${box.y.toFixed(2)}, w=${box.width.toFixed(2)}, h=${box.height.toFixed(2)}]`;
}

function formatShape(name: string, { shape }: FrameArea): string[] {
  if (shape?.type === "ellipse") {
    return [`The ${name} area is the ellipse inscribed in its box, not the whole box.`];
  }
  if (shape?.type === "polygon") {
    const points = shape.points.map(({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`);
    return [
      `The ${name} area is the polygon ${points.join(", ")} inside its box, not the whole box.`,
    ];
  }
  return [];
}

function formatClipDescription(clip: EntranceClipInput): string {
  const parts = [`Camera "${clip.label}" (id: ${clip.cameraId}), view side: ${clip.viewSide}.`];
  if (clip.doorNotes) {
    parts.push(`Operator notes: ${clip.doorNotes}`);
  }
  if (clip.doorGeometry) {
    const { shape, arrow, inArea } = clip.doorGeometry;
    const doorBox = `Doorway box ${formatBox(clip.doorGeometry)}`;
    if (arrow) {
      parts.push(
        `${doorBox} and IN arrow from (${arrow.fromX.toFixed(2)}, ${arrow.fromY.toFixed(2)}) to (${arrow.toX.toFixed(2)}, ${arrow.toY.toFixed(2)}).`,
      );
    } else if (inArea) {
      parts.push(
        `${doorBox} and IN area box ${formatBox(inArea)}. The IN area marks the inside of the store.`,
      );
    }
    parts.push(...formatShape("doorway", clip.doorGeometry));
    if (inArea) parts.push(...formatShape("IN", inArea));

    const inOverlay = inArea ? `IN area ${inArea.shape?.type ?? "box"}` : "IN arrow";
    if (clip.overlayMode === "svg") {
      parts.push(
        `Video overlay includes the green DOOR ${shape?.type ?? "box"} and orange ${inOverlay}.`,
      );
    } else if (clip.overlayMode === "box_only") {
      const missing = inArea ? "IN area" : "arrow";
      parts.push(
        `Video overlay includes only the green DOOR box (no ${missing} drawn on video; use the reference image and ${inArea ? "IN area" : "IN arrow"} coordinates above for inward direction).`,
      );
    }
  }
  return parts.join(" ");
}

async function countEntranceWindow(
  windowInput: EntranceWindowDecisionInput,
  apiKey: string,
  signal?: AbortSignal,
): Promise<EntranceWindowDecisionResult> {
  if (windowInput.clips.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "No camera clips provided for window." });
  }
  signal?.throwIfAborted();

  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

  const overlapRule =
    windowInput.overlapSec > 0
      ? `Each clip begins with ${windowInput.overlapSec}s labeled [CONTEXT], followed by ${windowInput.clipDurationSec}s labeled [COUNT] (${windowInput.windowStartIso} to ${windowInput.windowEndIso}). Use [CONTEXT] to establish movement and exclude crossings completed there. A crossing that starts in [CONTEXT] and finishes in [COUNT] belongs to [COUNT].`
      : `Each clip covers the counting window ${windowInput.windowStartIso} to ${windowInput.windowEndIso} (${windowInput.clipDurationSec}s, labeled [COUNT]).`;

  const inputBlocks: Decisions.DecisionInputContent[] = [
    {
      type: "text",
      text: [
        `Count customer crossings in both directions through one store doorway from ${windowInput.clips.length} synchronized camera angle(s).`,
        "All clips show the SAME doorway at the SAME time. Match the same person and crossing across camera angles and count that crossing once.",
        overlapRule,
        "Use each camera's doorway area, IN arrow or IN area wherever available, reference image, and notes. A walk-in completes a crossing from outside to inside in the direction of the IN arrow or toward the IN area. A walk-out completes a crossing from inside to outside in the opposite direction. Count only completed crossings during [COUNT]. Ignore people passing by, lingering in the doorway, or walking away after a crossing that already finished.",
      ].join(" "),
    },
  ];

  for (const clip of windowInput.clips) {
    inputBlocks.push({
      type: "text",
      text: formatClipDescription(clip),
    });

    const refBase64 = stripJpegDataUrl(clip.referenceImage);
    if (refBase64) {
      inputBlocks.push({
        type: "image",
        data: refBase64,
        mime_type: "image/jpeg",
        resolution: "low",
      });
    }

    inputBlocks.push({
      type: "video",
      data: clip.videoMp4.toString("base64"),
      mime_type: "video/mp4",
      name: clip.cameraId,
      resolution: windowInput.videoResolution,
      processing: windowInput.videoProcessing,
    });
  }

  let response: Decisions.CreateDecisionResponse;
  try {
    response = await ai.decisions.create(
      {
        model: "gemini-decision-2",
        input: inputBlocks,
        questions: {
          has_entry: {
            type: "noul",
            instructions:
              "Did at least one customer finish walking INTO the store through the marked doorway during the COUNT window?",
          },
          entry_count: {
            type: "score",
            instructions:
              "How many customer walk-ins finished crossing INTO the store through the marked doorway during [COUNT], counting each crossing once across all angles?",
            criteria: CUSTOMER_CRITERIA,
          },
          over_limit: {
            type: "noul",
            instructions: `Did more than ${MAX_ENTRANCE_WINDOW_COUNT} customer walk-ins finish crossing INTO the store during [COUNT]?`,
          },
          has_exit: {
            type: "noul",
            instructions:
              "Did at least one customer finish walking OUT OF the store through the marked doorway during [COUNT]?",
          },
          exit_count: {
            type: "score",
            instructions:
              "How many customer walk-outs finished crossing OUT OF the store through the marked doorway during [COUNT], counting each crossing once across all angles?",
            criteria: CUSTOMER_CRITERIA,
          },
          exit_over_limit: {
            type: "noul",
            instructions: `Did more than ${MAX_ENTRANCE_WINDOW_COUNT} customer walk-outs finish crossing OUT OF the store during [COUNT]?`,
          },
        },
      },
      {
        timeout_ms: 90_000,
        retries: { strategy: "none" },
        ...(signal && { signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) }),
      },
    );
  } catch (error) {
    throwGeminiDecisionError(
      error,
      "Gemini could not analyze the entrance video window.",
      "Gemini blocked the entrance video.",
    );
  }

  const answers = response.answers ?? {};
  const threshold = windowInput.minEntryConfidence ?? DEFAULT_COUNTING_CONFIG.minEntryConfidence;
  const entry = parseCrossings(answers, "entry", threshold);
  const exit = parseCrossings(answers, "exit", threshold);
  if (!entry && !exit) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return valid crossing counts.",
    });
  }

  const missingDirection = !entry ? "walk-in" : !exit ? "walk-out" : null;
  return {
    hasEntry: entry?.hasCrossing ?? null,
    hasEntryConfidence: entry?.presenceConfidence ?? null,
    entryCount: entry?.count ?? null,
    entryCountConfidence: entry?.countConfidence ?? null,
    exitCount: exit?.count ?? null,
    exitCountConfidence: exit?.countConfidence ?? null,
    exitOverLimit: exit?.overLimit ?? null,
    overLimit: entry?.overLimit ?? null,
    overLimitConfidence: entry?.overLimitConfidence ?? null,
    probabilities: entry?.probabilities ?? null,
    ...(missingDirection && {
      errorMessage: `Gemini did not return a valid ${missingDirection} count.`,
    }),
  };
}

function parseCrossings(
  answers: NonNullable<Decisions.CreateDecisionResponse["answers"]>,
  direction: "entry" | "exit",
  threshold: number,
) {
  const presence = noulAnswerSchema.safeParse(answers[`has_${direction}`]);
  const limit = noulAnswerSchema.safeParse(
    answers[direction === "entry" ? "over_limit" : "exit_over_limit"],
  );
  if (!presence.success || !limit.success) return null;

  const hasCrossing = presence.data.noul >= threshold;
  const flags = {
    hasCrossing,
    presenceConfidence: presence.data.confidence,
    overLimit: limit.data.noul > 0.5,
    overLimitConfidence: limit.data.confidence,
  };
  if (flags.overLimit) {
    return {
      ...flags,
      count: null,
      countConfidence: null,
      probabilities: null,
    };
  }

  const score = crossingScoreSchema.safeParse(answers[`${direction}_count`]);
  if (!score.success) {
    return hasCrossing ? null : { ...flags, count: 0, countConfidence: null, probabilities: null };
  }

  const { level, normalized } = pickArgmaxScore(score.data.probabilities, CUSTOMER_CRITERIA.length);
  return {
    ...flags,
    count: hasCrossing ? level : 0,
    countConfidence: score.data.confidence,
    probabilities: normalized,
  };
}
