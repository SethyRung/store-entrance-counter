import { GoogleGenAI } from "@google/genai";
import type { Decisions } from "@google/genai";
import { createError } from "h3";
import type {
  CameraViewSide,
  DoorwayGeometry,
  VideoProcessingMode,
  VideoResolution,
} from "#shared/types/counter";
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

const entryScoreSchema = createScoreAnswerSchema(CUSTOMER_CRITERIA.length);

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
  hasEntry: boolean;
  hasEntryConfidence: number;
  entryCount: number | null;
  entryCountConfidence: number | null;
  overLimit: boolean;
  overLimitConfidence: number;
  probabilities: Record<string, number> | null;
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

function formatClipDescription(clip: EntranceClipInput): string {
  const parts = [`Camera "${clip.label}" (id: ${clip.cameraId}), view side: ${clip.viewSide}.`];
  if (clip.doorNotes) {
    parts.push(`Operator notes: ${clip.doorNotes}`);
  }
  if (clip.doorGeometry) {
    const { box, arrow } = clip.doorGeometry;
    parts.push(
      `Doorway box [x=${box.x.toFixed(2)}, y=${box.y.toFixed(2)}, w=${box.width.toFixed(2)}, h=${box.height.toFixed(2)}] and IN arrow from (${arrow.fromX.toFixed(2)}, ${arrow.fromY.toFixed(2)}) to (${arrow.toX.toFixed(2)}, ${arrow.toY.toFixed(2)}).`,
    );
    if (clip.overlayMode === "svg") {
      parts.push("Video overlay includes the green DOOR box and orange IN arrow.");
    } else if (clip.overlayMode === "box_only") {
      parts.push(
        "Video overlay includes only the green DOOR box (no arrow drawn on video; use the reference image and IN arrow coordinates above for inward direction).",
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
      ? `Each clip begins with ${windowInput.overlapSec}s of context labeled [CONTEXT], followed by ${windowInput.clipDurationSec}s labeled [COUNT] (${windowInput.windowStartIso} to ${windowInput.windowEndIso}). Do NOT count anyone who already crossed the doorway during [CONTEXT] or who is already inside the store when [COUNT] begins—even if they are still walking away from the doorway toward the counter. Count a customer ONLY if they newly finish crossing from outside to inside through the marked doorway during [COUNT].`
      : `Each clip covers the counting window ${windowInput.windowStartIso} to ${windowInput.windowEndIso} (${windowInput.clipDurationSec}s, labeled [COUNT]).`;

  const hasAnySvgArrow = windowInput.clips.some((clip) => clip.overlayMode === "svg");
  const directionRule = hasAnySvgArrow
    ? "Use each camera's DOOR box, IN arrow (on video/reference image), and notes to judge inward crossings. Do not count people merely walking past outside, standing in the doorway without entering, or exiting outward."
    : "Use each camera's DOOR box, reference image, coordinates, and notes to judge inward crossings. Do not count people merely walking past outside, standing in the doorway without entering, or exiting outward.";

  const inputBlocks: Decisions.DecisionInputContent[] = [
    {
      type: "text",
      text: [
        `You are counting walk-in customers entering a single physical store entrance captured simultaneously from ${windowInput.clips.length} synchronized camera angle(s).`,
        "All camera clips below show the SAME doorway at the SAME time. Correlate people visible across multiple angles so each customer entering is counted ONCE across all cameras combined.",
        overlapRule,
        directionRule,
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
              "How many distinct customers finished walking INTO the store through the marked doorway across all camera angles combined during the COUNT window?",
            criteria: CUSTOMER_CRITERIA,
          },
          over_limit: {
            type: "noul",
            instructions: `Did more than ${MAX_ENTRANCE_WINDOW_COUNT} distinct customers finish walking INTO the store during the COUNT window?`,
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
  const hasEntryParsed = noulAnswerSchema.safeParse(answers.has_entry);
  const overLimitParsed = noulAnswerSchema.safeParse(answers.over_limit);
  if (!hasEntryParsed.success || !overLimitParsed.success) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return valid entrance decision flags.",
    });
  }

  const threshold = windowInput.minEntryConfidence ?? DEFAULT_COUNTING_CONFIG.minEntryConfidence;
  const hasEntry = hasEntryParsed.data.noul >= threshold;
  const overLimit = overLimitParsed.data.noul > 0.5;

  if (overLimit) {
    return {
      hasEntry,
      hasEntryConfidence: hasEntryParsed.data.confidence,
      entryCount: null,
      entryCountConfidence: null,
      overLimit: true,
      overLimitConfidence: overLimitParsed.data.confidence,
      probabilities: null,
    };
  }

  const entryParsed = entryScoreSchema.safeParse(answers.entry_count);
  if (!entryParsed.success) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return a valid entrance walk-in count.",
    });
  }

  const { level, normalized } = pickArgmaxScore(
    entryParsed.data.probabilities,
    CUSTOMER_CRITERIA.length,
  );

  return {
    hasEntry,
    hasEntryConfidence: hasEntryParsed.data.confidence,
    entryCount: hasEntry ? level : 0,
    entryCountConfidence: entryParsed.data.confidence,
    overLimit: false,
    overLimitConfidence: overLimitParsed.data.confidence,
    probabilities: normalized,
  };
}
