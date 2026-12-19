import { GoogleGenAI } from "@google/genai";
import type { Decisions } from "@google/genai";
import { createError } from "h3";
import { z } from "zod";
import type { ImageInput } from "./read-image";

const MAX_COUNT = 10;
const criteria = Array.from(
  { length: MAX_COUNT + 1 },
  (_, count) => `${count} ${count === 1 ? "person" : "people"}`,
);
const probability = z.number().min(0).max(1);
const answersSchema = z.object({
  over_limit: z.object({ type: z.literal("noul"), noul: probability, confidence: probability }),
  people_count: z.object({
    type: z.literal("score"),
    confidence: probability,
    probabilities: z
      .partialRecord(z.enum(Object.keys(criteria)), probability)
      .refine((probabilities) => Object.values(probabilities).some((value) => (value ?? 0) > 0)),
  }),
});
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

export async function countPeople(image: ImageInput, apiKey: string) {
  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

  const input: Decisions.CreateDecisionRequest["input"] = [
    {
      type: "image",
      data: image.data.toString("base64"),
      mime_type: image.mimeType,
      resolution: "medium",
    },
  ];

  const ask = (questions: Decisions.CreateDecisionRequest["questions"]) =>
    ai.decisions
      .create(
        { model: "gemini-decision-2", input, questions },
        { timeout_ms: 15_000, retries: { strategy: "none" } },
      )
      .catch((error: unknown) => {
        const upstream = geminiErrorSchema.safeParse(error);
        if (upstream.success && (upstream.data.statusCode ?? upstream.data.status) === 400) {
          const safety = safetyPayloadSchema.safeParse(upstream.data.error);
          if (safety.success) {
            throw createError({
              statusCode: 400,
              statusMessage: "Gemini blocked the image.",
              data: safety.data,
            });
          }
        }
        throw createError({
          statusCode: 502,
          statusMessage: "Gemini could not analyze the image.",
        });
      });

  const response = await ask({
    people_count: {
      type: "score",
      instructions: "Count the exact number of people visible in the photo.",
      criteria,
    },
    over_limit: {
      type: "noul",
      instructions: `Are there more than ${MAX_COUNT} people visible in the photo?`,
    },
  });

  const answers = answersSchema.safeParse(response.answers);
  if (!answers.success) {
    throw createError({ statusCode: 502, statusMessage: "Gemini did not return a valid count." });
  }

  const { people_count: count, over_limit: limit } = answers.data;
  const overLimit = limit.noul > 0.5;
  let mostLikely = 0;
  for (let level = 1; level < criteria.length; level++) {
    if ((count.probabilities[level] ?? 0) > (count.probabilities[mostLikely] ?? 0)) {
      mostLikely = level;
    }
  }
  return {
    count: overLimit ? null : mostLikely,
    overLimit,
    countConfidence: count.confidence,
    overLimitConfidence: limit.confidence,
  };
}
