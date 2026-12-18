import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  buildEntranceContextText,
  buildEntranceDecisionQuestions,
  parseDecisionAnswers,
} from "~~/shared/utils/decision-parser";

const FrameSchema = z.object({
  timestampSec: z.number().min(0),
  dataBase64: z.string().min(16).max(3_000_000),
  mimeType: z.literal("image/jpeg"),
});

const EntranceConfigSchema = z.object({
  orientation: z.enum(["horizontal", "vertical"]),
  position: z.number().min(0.05).max(0.95),
  spanStart: z.number().min(0).max(0.95),
  spanEnd: z.number().min(0.05).max(1),
  insideSide: z.enum(["top", "bottom", "left", "right"]),
  burnOverlayOnFrames: z.boolean(),
});

const AnalyzeRequestSchema = z.object({
  frames: z.array(FrameSchema).min(2).max(6),
  windowStartSec: z.number().min(0),
  windowEndSec: z.number().min(0),
  entranceConfig: EntranceConfigSchema,
  currentOccupancy: z.number().int().min(0),
  confidenceThreshold: z.number().min(0.1).max(0.99),
  reviewEnabled: z.boolean().optional().default(true),
  cameraIssueThreshold: z.number().min(0.1).max(0.99).nullable().optional(),
});

const MAX_TOTAL_BASE64_BYTES = 8 * 1024 * 1024;

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  const apiKey = config.geminiApiKey?.trim();
  if (!apiKey) {
    throw createError({
      statusCode: 503,
      statusMessage: "NUXT_GEMINI_API_KEY is not configured on the server.",
    });
  }

  const rawBody = await readBody(event);
  const parsed = AnalyzeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid analysis payload.",
      data: parsed.error.flatten(),
    });
  }

  const req = parsed.data;
  const totalPayloadSize = req.frames.reduce((sum, f) => sum + f.dataBase64.length, 0);
  if (totalPayloadSize > MAX_TOTAL_BASE64_BYTES) {
    throw createError({
      statusCode: 413,
      statusMessage: "Captured frame payload exceeds 8MB limit.",
    });
  }

  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
  const contextText = buildEntranceContextText(req);
  const questions = buildEntranceDecisionQuestions(req.entranceConfig);

  const startedAt = performance.now();
  try {
    const response = await ai.decisions.create({
      model: "gemini-decision-2",
      input: [
        { type: "text", text: contextText },
        ...req.frames.map((frame) => ({
          type: "image" as const,
          data: frame.dataBase64,
          mime_type: frame.mimeType,
        })),
      ],
      questions,
    });

    const latencyMs = performance.now() - startedAt;
    const inputTokens = response.usage?.total_input_tokens ?? 0;
    const outputTokens = response.usage?.total_output_tokens ?? 0;

    return parseDecisionAnswers(
      response.answers,
      req.confidenceThreshold,
      {
        latencyMs,
        inputTokens,
        outputTokens,
        model: "gemini-decision-2",
      },
      {
        reviewEnabled: req.reviewEnabled,
        cameraIssueThreshold: req.cameraIssueThreshold,
      },
    );
  } catch (err: any) {
    const status = typeof err?.status === "number" ? err.status : 502;
    throw createError({
      statusCode: status,
      statusMessage: err?.message || "Gemini Decisions API request failed.",
    });
  }
});
