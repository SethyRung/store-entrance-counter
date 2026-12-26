import type { Decisions } from "@google/genai";
import { createError } from "h3";
import type { VideoProcessingMode, VideoResolution } from "#shared/types/counter";
import {
  createScoreAnswerSchema,
  noulAnswerSchema,
  pickArgmaxScore,
} from "#server/utils/decision-answers";
import { requestDecision } from "#server/utils/decision-client";
import { formatBox, formatShape, stripJpegDataUrl } from "#server/utils/decision-prompt";
import type { WindowClip } from "#server/utils/window-clips";

const MAX_ORDERS = 10;
const MAX_ORDER_CUSTOMERS = 20;

function countCriteria(max: number, noun: string) {
  return Array.from({ length: max + 1 }, (_, count) => {
    if (count === max) return `${count} or more ${noun}s`;
    return `${count} ${noun}${count === 1 ? "" : "s"}`;
  });
}

const ORDER_CRITERIA = countCriteria(MAX_ORDERS, "order");
const CUSTOMER_CRITERIA = countCriteria(MAX_ORDER_CUSTOMERS, "customer");
const orderScoreSchema = createScoreAnswerSchema(ORDER_CRITERIA.length);
const customerScoreSchema = createScoreAnswerSchema(CUSTOMER_CRITERIA.length);

export interface OrderCount {
  orders: number;
  /** Customers in the groups that ordered. */
  people: number;
}

export interface OrderWindowInput {
  clips: readonly WindowClip[];
  clipDurationSec: number;
  overlapSec: number;
  videoResolution: VideoResolution;
  videoProcessing: VideoProcessingMode;
  minConfidence: number;
}

export interface OrderCounter {
  countOrders?: (input: OrderWindowInput, signal?: AbortSignal) => Promise<OrderCount>;
}

export function createOrderCounter(config: { geminiApiKey?: string }): OrderCounter {
  const key = config.geminiApiKey?.trim();
  return { countOrders: key ? (input, signal) => countOrders(input, key, signal) : undefined };
}

function formatClip({ entry, geometry, crop, overlayMode }: WindowClip): string {
  const parts = [`Camera "${entry.label}".`];
  const hasReference = Boolean(entry.metadata?.counterReferenceImage);
  if (crop) {
    parts.push(
      `The video is zoomed in on the counter: it shows only the part ${formatBox({ box: crop })} of the full camera picture${hasReference ? ", while the reference image shows the full picture" : ""}. The coordinates below are for the video.`,
    );
  }
  if (geometry) {
    parts.push(
      `Counter area box ${formatBox(geometry)}, where customers stand to order.`,
      ...formatShape("counter", geometry),
    );
    if (overlayMode === "svg") parts.push("The area is outlined in green on the video.");
    if (overlayMode === "box_only") parts.push("Only its box is drawn in green on the video.");
  }
  return parts.join(" ");
}

async function countOrders(
  { clips, clipDurationSec, overlapSec, minConfidence, ...video }: OrderWindowInput,
  apiKey: string,
  signal?: AbortSignal,
): Promise<OrderCount> {
  const input: Decisions.DecisionInputContent[] = [
    {
      type: "text",
      text: [
        `Count the orders customers finish at one store counter, from ${clips.length} synchronized camera angle(s).`,
        "All clips show the SAME counter at the SAME time. Match the same customers across angles and count each order once.",
        overlapSec > 0
          ? `Each clip begins with ${overlapSec}s labeled [CONTEXT], followed by ${clipDurationSec}s labeled [COUNT]. Use [CONTEXT] only to understand what is going on.`
          : `Each clip is ${clipDurationSec}s long and labeled [COUNT].`,
        "An order finishes when the customer has paid, or has ordered and steps away from the counter. Count it only if that moment is during [COUNT]. Do not count customers who are still waiting, choosing, ordering, or paying when the clip ends, who only pick up a finished order, ask something, or walk past.",
        "Staff are not customers: ignore people behind the counter, wearing staff uniforms or aprons, serving, or cleaning.",
      ].join(" "),
    },
  ];
  for (const clip of clips) {
    input.push({ type: "text", text: formatClip(clip) });
    const reference = stripJpegDataUrl(clip.entry.metadata?.counterReferenceImage);
    if (reference) {
      input.push({ type: "image", data: reference, mime_type: "image/jpeg", resolution: "low" });
    }
    input.push({
      type: "video",
      data: clip.videoMp4.toString("base64"),
      mime_type: "video/mp4",
      name: clip.entry.id,
      resolution: video.videoResolution,
      processing: video.videoProcessing,
    });
  }

  const answers = await requestDecision({
    apiKey,
    input,
    questions: {
      has_order: {
        type: "noul",
        instructions: "Did at least one customer finish an order at the counter during [COUNT]?",
      },
      order_count: {
        type: "score",
        instructions: "How many orders did customers finish at the counter during [COUNT]?",
        criteria: ORDER_CRITERIA,
      },
      customer_count: {
        type: "score",
        instructions:
          "How many customers in total belong to the groups that finished those orders? Include companions who came to the counter with the person ordering.",
        criteria: CUSTOMER_CRITERIA,
      },
    },
    signal,
    failureMessage: "Gemini could not count the orders.",
    blockedMessage: "Gemini blocked the counter video.",
  });

  const presence = noulAnswerSchema.safeParse(answers.has_order);
  if (presence.success && presence.data.noul < minConfidence) return { orders: 0, people: 0 };
  const orderScore = orderScoreSchema.safeParse(answers.order_count);
  if (!presence.success || !orderScore.success) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return a valid order count.",
    });
  }
  const orders = pickArgmaxScore(orderScore.data.probabilities, ORDER_CRITERIA.length).level;
  if (!orders) return { orders: 0, people: 0 };
  const customers = customerScoreSchema.safeParse(answers.customer_count);
  const people = customers.success
    ? pickArgmaxScore(customers.data.probabilities, CUSTOMER_CRITERIA.length).level
    : 0;
  return { orders, people: Math.max(orders, people) };
}
