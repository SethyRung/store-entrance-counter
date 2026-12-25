import type { Decisions } from "@google/genai";
import { createError } from "h3";
import type { TableState, TableZone, ZoneReading } from "#shared/types/tables";
import { MAX_ZONE_PEOPLE } from "#shared/utils/tables";
import {
  createChoiceAnswerSchema,
  createScoreAnswerSchema,
  pickArgmaxScore,
} from "#server/utils/decision-answers";
import { requestDecision } from "#server/utils/decision-client";
import { formatBox, formatShape, stripJpegDataUrl } from "#server/utils/decision-prompt";

const MIN_STATE_CONFIDENCE = 0.6;

const STATE_CRITERIA: Record<TableState, string> = {
  occupied:
    "Customers are using the table. This includes guests who stepped away but left belongings or unfinished food.",
  needs_cleaning:
    "Customers have left and used dishes, leftovers, trash, or spills remain, even if staff are clearing them now.",
  clean: "No customers and nothing left to clear. Condiments, menus, and set cutlery are normal.",
};

const PEOPLE_CRITERIA = Array.from({ length: MAX_ZONE_PEOPLE + 1 }, (_, count) => {
  if (count === MAX_ZONE_PEOPLE) return `${count} or more customers`;
  return count === 1 ? "1 customer" : `${count} customers`;
});

const stateSchema = createChoiceAnswerSchema(Object.keys(STATE_CRITERIA) as TableState[]);
const peopleSchema = createScoreAnswerSchema(PEOPLE_CRITERIA.length);

export interface TableFrameInput {
  cameraLabel: string;
  frame: Buffer;
  /** The camera's frame with the zones outlined and named, from when they were drawn. */
  referenceImage: string | null;
  zones: readonly TableZone[];
}

export interface TableReader {
  readTables?: (input: TableFrameInput, signal?: AbortSignal) => Promise<ZoneReading[]>;
}

export function createTableReader(config: { geminiApiKey?: string }): TableReader {
  const key = config.geminiApiKey?.trim();
  return { readTables: key ? (input, signal) => readTables(input, key, signal) : undefined };
}

async function readTables(
  { cameraLabel, frame, referenceImage, zones }: TableFrameInput,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ZoneReading[]> {
  const refBase64 = stripJpegDataUrl(referenceImage);
  const input: Decisions.DecisionInputContent[] = [
    {
      type: "text",
      text: [
        `Read the state of marked areas in a restaurant from camera "${cameraLabel}".`,
        "Judge each area only by what belongs to it. A person or dish at a neighboring table that overlaps an area in the image does not count.",
        "Staff are not customers: ignore people wearing uniforms or aprons, working behind the counter, serving, or cleaning.",
        "Coordinates are fractions of the frame's width and height, measured from the top left.",
        ...zones.flatMap((zone) => [
          `${zone.kind === "queue" ? "Queue" : "Table"} "${zone.name}": box ${formatBox(zone.area)}.`,
          ...formatShape(`"${zone.name}"`, zone.area),
        ]),
      ].join("\n"),
    },
  ];
  if (refBase64) {
    input.push(
      {
        type: "text",
        text: "Reference image: the outlines and names show where each area is. It is an old picture, so never use it to judge the current state.",
      },
      { type: "image", data: refBase64, mime_type: "image/jpeg", resolution: "medium" },
    );
  }
  input.push(
    { type: "text", text: "Current frame. Answer every question from this image." },
    {
      type: "image",
      data: frame.toString("base64"),
      mime_type: "image/jpeg",
      resolution: "high",
    },
  );

  const questions: Decisions.CreateDecisionRequest["questions"] = {};
  zones.forEach((zone, index) => {
    if (zone.kind === "table") {
      questions[`state_${index}`] = {
        type: "choice",
        instructions: `What is the state of table "${zone.name}" in the current frame?`,
        criteria: STATE_CRITERIA,
      };
    }
    questions[`people_${index}`] = {
      type: "score",
      instructions:
        zone.kind === "queue"
          ? `How many customers are waiting in the queue area "${zone.name}" in the current frame? Exclude customers seated at tables and people only walking past.`
          : `How many customers are seated at table "${zone.name}" in the current frame?`,
      criteria: PEOPLE_CRITERIA,
    };
  });

  const answers = await requestDecision({
    apiKey,
    input,
    questions,
    signal,
    failureMessage: "Gemini could not read the tables.",
    blockedMessage: "Gemini blocked the table image.",
  });

  const readings = zones.map((zone, index): ZoneReading => {
    const score = peopleSchema.safeParse(answers[`people_${index}`]);
    const people = score.success
      ? pickArgmaxScore(score.data.probabilities, PEOPLE_CRITERIA.length).level
      : null;
    if (zone.kind === "queue") return { kind: "queue", zoneId: zone.id, people };
    const answer = stateSchema.safeParse(answers[`state_${index}`]);
    const state =
      answer.success && answer.data.confidence >= MIN_STATE_CONFIDENCE ? answer.data.choice : null;
    return { kind: "table", zoneId: zone.id, state, people };
  });
  const answered = zones.some(
    (_, index) => answers[`people_${index}`] || answers[`state_${index}`],
  );
  if (!answered) {
    throw createError({
      statusCode: 502,
      statusMessage: "Gemini did not return valid table readings.",
    });
  }
  return readings;
}
