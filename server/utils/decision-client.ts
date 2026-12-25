import { GoogleGenAI } from "@google/genai";
import type { Decisions } from "@google/genai";
import { throwGeminiDecisionError } from "#server/utils/decision-answers";

const DECISION_MODEL = "gemini-decision-2";
const DECISION_TIMEOUT_MS = 90_000;

export async function requestDecision(options: {
  apiKey: string;
  input: Decisions.DecisionInputContent[];
  questions: Decisions.CreateDecisionRequest["questions"];
  signal?: AbortSignal;
  failureMessage: string;
  blockedMessage: string;
}): Promise<NonNullable<Decisions.CreateDecisionResponse["answers"]>> {
  options.signal?.throwIfAborted();
  const ai = new GoogleGenAI({ apiKey: options.apiKey, apiVersion: "v1beta" });
  const deadline = AbortSignal.timeout(DECISION_TIMEOUT_MS);
  try {
    const response = await ai.decisions.create(
      { model: DECISION_MODEL, input: options.input, questions: options.questions },
      {
        timeout_ms: DECISION_TIMEOUT_MS,
        retries: { strategy: "none" },
        signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
      },
    );
    return response.answers ?? {};
  } catch (error) {
    throwGeminiDecisionError(error, options.failureMessage, options.blockedMessage);
  }
}
