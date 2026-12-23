import { z } from "zod";
import type { CountingWindowRecord } from "#shared/types/counter";

export const REVIEWABLE_WINDOW_STATUSES = ["skipped", "dropped"] as const;

export const countingWindowCorrectionSchema = z.strictObject({
  entries: z.int32().nonnegative(),
  reason: z.string().trim().min(1, "Enter a reason for the correction.").max(500),
  alreadyIncluded: z.boolean(),
});

export function isCountingWindowReviewable(window: CountingWindowRecord) {
  return (
    !window.correction &&
    (REVIEWABLE_WINDOW_STATUSES.some((status) => status === window.status) ||
      (window.status === "scored" && window.overLimit === true))
  );
}
