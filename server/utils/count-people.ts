import { GoogleGenAI } from "@google/genai";
import type { Decisions } from "@google/genai";
import { createError } from "h3";
import { z } from "zod";
import type { ImageInput } from "./read-image";

const MAX_COUNT = 100;
const RANGE_SIZE = 10;
const baseRange = { min: 0, max: RANGE_SIZE };
const ranges = [
  baseRange,
  ...Array.from({ length: MAX_COUNT / RANGE_SIZE - 1 }, (_, index) => ({
    min: (index + 1) * RANGE_SIZE + 1,
    max: (index + 2) * RANGE_SIZE,
  })),
];
type CountRange = (typeof ranges)[number];
const rangeId = ({ min, max }: CountRange) => `${min}_${max}`;
const rangeCriteria = Object.fromEntries(
  ranges.map((range) => [rangeId(range), `${range.min}–${range.max} people`]),
);
const countCriteria = (range: CountRange) =>
  Array.from({ length: range.max - range.min + 1 }, (_, index) => {
    const count = range.min + index;
    return `${count} ${count === 1 ? "person" : "people"}`;
  });
const baseCriteria = countCriteria(baseRange);
const probability = z.number().min(0).max(1);
const limitAnswerSchema = z.object({
  over_limit: z.object({ type: z.literal("noul"), noul: probability, confidence: probability }),
});
const rangeAnswerSchema = z.object({
  people_range: z.object({
    type: z.literal("choice"),
    choice: z.string(),
    confidence: probability,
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

function parseCountScore(answers: Decisions.CreateDecisionResponse["answers"], criteria: string[]) {
  const scoreAnswer = z
    .object({
      people_count: z.object({
        type: z.literal("score"),
        confidence: probability,
        probabilities: z
          .partialRecord(z.enum(Object.keys(criteria)), probability)
          .refine((probabilities) =>
            Object.values(probabilities).some((value) => (value ?? 0) > 0),
          ),
      }),
    })
    .safeParse(answers);
  if (!scoreAnswer.success) {
    throw createError({ statusCode: 502, statusMessage: "Gemini did not return a valid count." });
  }

  const count = scoreAnswer.data.people_count;
  let mostLikely = 0;
  for (let level = 1; level < criteria.length; level++) {
    if ((count.probabilities[level] ?? 0) > (count.probabilities[mostLikely] ?? 0)) {
      mostLikely = level;
    }
  }
  return { level: mostLikely, confidence: count.confidence };
}

export type PeopleCounter = {
  mode: "mock" | "live";
  count?: (image: ImageInput, signal?: AbortSignal) => ReturnType<typeof countPeople>;
};

export function createPeopleCounter(config: {
  geminiMode?: string;
  geminiApiKey?: string;
}): PeopleCounter {
  if (config.geminiMode !== "live") {
    return {
      mode: "mock",
      count: async () => ({
        count: 3,
        overLimit: false,
        rangeConfidence: 0.9,
        countConfidence: 0.9,
        overLimitConfidence: 0.9,
      }),
    };
  }

  const key = config.geminiApiKey?.trim();
  return {
    mode: "live",
    count: key ? (image, signal) => countPeople(image, key, signal) : undefined,
  };
}

async function countPeople(image: ImageInput, apiKey: string, signal?: AbortSignal) {
  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

  const input: Decisions.CreateDecisionRequest["input"] = [
    {
      type: "image",
      data: image.data.toString("base64"),
      mime_type: image.mimeType,
      resolution: "medium",
    },
  ];

  const ask = (questions: Decisions.CreateDecisionRequest["questions"]) => {
    signal?.throwIfAborted();
    return ai.decisions
      .create(
        { model: "gemini-decision-2", input, questions },
        {
          timeout_ms: 15_000,
          retries: { strategy: "none" },
          ...(signal && { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }),
        },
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
  };

  const countInstructions = "Count the exact number of people visible in the photo.";
  const firstResponse = await ask({
    people_count: {
      type: "score",
      instructions: countInstructions,
      criteria: baseCriteria,
    },
    people_range: {
      type: "choice",
      instructions: "Which range contains the total number of people visible in the photo?",
      criteria: rangeCriteria,
    },
    over_limit: {
      type: "noul",
      instructions: `Are there more than ${MAX_COUNT} people visible in the photo?`,
    },
  });

  const limitAnswer = limitAnswerSchema.safeParse(firstResponse.answers);
  if (!limitAnswer.success) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return a valid count limit.",
    });
  }

  const limit = limitAnswer.data.over_limit;
  if (limit.noul > 0.5) {
    return {
      count: null,
      overLimit: true,
      rangeConfidence: null,
      countConfidence: null,
      overLimitConfidence: limit.confidence,
    };
  }

  const rangeAnswer = rangeAnswerSchema.safeParse(firstResponse.answers);
  const range =
    rangeAnswer.success &&
    ranges.find((item) => rangeId(item) === rangeAnswer.data.people_range.choice);
  if (!rangeAnswer.success || !range) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return a valid count range.",
    });
  }

  let count: ReturnType<typeof parseCountScore>;
  if (range === baseRange) {
    count = parseCountScore(firstResponse.answers, baseCriteria);
  } else {
    const criteria = countCriteria(range);
    const scoreResponse = await ask({
      people_count: {
        type: "score",
        instructions: countInstructions,
        criteria,
      },
    });
    count = parseCountScore(scoreResponse.answers, criteria);
  }

  return {
    count: range.min + count.level,
    overLimit: false,
    rangeConfidence: rangeAnswer.data.people_range.confidence,
    countConfidence: count.confidence,
    overLimitConfidence: limit.confidence,
  };
}
