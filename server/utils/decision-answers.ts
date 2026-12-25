import { createError } from "h3";
import { z } from "zod";

export const probabilitySchema = z.number().min(0).max(1);

export const noulAnswerSchema = z.object({
  type: z.literal("noul"),
  noul: probabilitySchema,
  confidence: probabilitySchema,
});

export function createChoiceAnswerSchema<const Option extends string>(options: readonly Option[]) {
  return z.object({
    type: z.literal("choice"),
    choice: z.enum(options),
    confidence: probabilitySchema,
  });
}

export function createScoreAnswerSchema(criteriaLength: number) {
  const validKeys = Array.from({ length: criteriaLength }, (_, idx) => String(idx));
  return z.object({
    type: z.literal("score"),
    confidence: probabilitySchema,
    probabilities: z
      .partialRecord(z.enum(validKeys), probabilitySchema)
      .refine((probs) => Object.values(probs).some((value) => (value ?? 0) > 0)),
  });
}

export function pickArgmaxScore(
  probabilities: Partial<Record<string, number>>,
  criteriaLength: number,
): { level: number; normalized: Record<string, number> } {
  const normalized: Record<string, number> = {};
  let bestLevel = 0;
  let bestProb = -1;
  for (let i = 0; i < criteriaLength; i++) {
    const key = String(i);
    const value = probabilities[key] ?? 0;
    if (value > 0) normalized[key] = value;
    if (value > bestProb) {
      bestProb = value;
      bestLevel = i;
    }
  }
  return { level: bestLevel, normalized };
}

const geminiErrorSchema = z.object({
  status: z.number().optional(),
  statusCode: z.number().optional(),
  error: z.unknown(),
});

const safetyDetailsSchema = z.object({
  code: z.enum(["safety", "prohibited_content", "blocklist", "image_safety", "content_blocked"]),
  message: z.string(),
});

const safetyPayloadSchema = z.union([
  z.object({ error: safetyDetailsSchema }).transform(({ error }) => error),
  safetyDetailsSchema,
]);

export function throwGeminiDecisionError(
  error: unknown,
  fallbackMessage = "Gemini could not analyze the media.",
  blockedMessage = "Gemini blocked the media.",
): never {
  const upstream = geminiErrorSchema.safeParse(error);
  if (upstream.success && (upstream.data.statusCode ?? upstream.data.status) === 400) {
    const safety = safetyPayloadSchema.safeParse(upstream.data.error);
    if (safety.success) {
      throw createError({
        statusCode: 400,
        statusMessage: blockedMessage,
        data: safety.data,
      });
    }
  }
  throw createError({
    statusCode: 502,
    statusMessage: fallbackMessage,
  });
}
