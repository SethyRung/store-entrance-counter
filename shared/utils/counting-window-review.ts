import { z } from "zod";
import type { CountingWindowRecord } from "#shared/types/counter";

export const REVIEWABLE_WINDOW_STATUSES = ["skipped", "dropped", "error"] as const;

export const countingWindowCorrectionSchema = z.strictObject({
  entries: z.int32().nonnegative(),
  exits: z.int32().nonnegative().optional(),
  reason: z.string().trim().min(1, "Enter a reason for the correction.").max(500),
  alreadyIncluded: z.boolean(),
});

type ReviewWindow = Pick<
  CountingWindowRecord,
  "status" | "correction" | "overLimit" | "exitOverLimit" | "exitCount" | "errorMessage"
>;

export function requiresWalkOutCorrection(window: ReviewWindow) {
  return (
    window.exitCount === null &&
    (window.exitOverLimit === true || (window.status === "scored" && window.errorMessage !== null))
  );
}

export function isCountingWindowReviewable(window: ReviewWindow) {
  return (
    !window.correction &&
    (REVIEWABLE_WINDOW_STATUSES.some((status) => status === window.status) ||
      (window.status === "scored" &&
        (window.overLimit === true ||
          window.exitOverLimit === true ||
          window.errorMessage !== null)))
  );
}
