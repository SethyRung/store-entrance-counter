import { db } from "hub:db";
import { eq } from "drizzle-orm";
import { createError, getRequestHeader, getValidatedRouterParams, readValidatedBody } from "h3";
import { z } from "zod";
import { countingWindows } from "#server/db/schema";
import { getActiveCctvWorker } from "#server/utils/cctv-worker";
import { correctCountingWindow } from "#server/utils/counting-windows";
import { defineAdminApiHandler } from "#server/utils/response";
import {
  countingWindowCorrectionSchema,
  isCountingWindowReviewable,
  requiresWalkOutCorrection,
} from "#shared/utils/counting-window-review";

const params = z.object({ id: z.uuid() });

export default defineAdminApiHandler(async (event, session) => {
  const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw createError({ statusCode: 415, statusMessage: "Send the correction as JSON." });
  }

  const { id } = await getValidatedRouterParams(event, (input) => params.parse(input));
  const input = await readValidatedBody(event, (body) =>
    countingWindowCorrectionSchema.parse(body),
  );
  const correction = {
    ...input,
    reviewedAt: new Date().toISOString(),
    reviewedBy: session.user.id,
  };
  const applied = await correctCountingWindow(id, correction);
  if (applied) {
    const worker = getActiveCctvWorker();
    if (applied.dailyTotal !== null) {
      worker?.notifyDailyEntryUpdated(applied.storeDate, applied.dailyTotal);
    }
    await worker?.refreshDailyTraffic(applied.storeDate);
    return correction;
  }

  const [window] = await db
    .select({
      correction: countingWindows.correction,
      status: countingWindows.status,
      entryCount: countingWindows.entryCount,
      exitCount: countingWindows.exitCount,
      overLimit: countingWindows.overLimit,
      exitOverLimit: countingWindows.exitOverLimit,
      errorMessage: countingWindows.errorMessage,
    })
    .from(countingWindows)
    .where(eq(countingWindows.id, id));
  if (!window) {
    throw createError({ statusCode: 404, statusMessage: "Counting window not found." });
  }
  const existing = window.correction;
  if (
    existing?.reviewedBy === correction.reviewedBy &&
    existing.entries === correction.entries &&
    existing.exits === correction.exits &&
    existing.reason === correction.reason &&
    existing.alreadyIncluded === correction.alreadyIncluded
  ) {
    return existing;
  }
  if (isCountingWindowReviewable(window)) {
    if (requiresWalkOutCorrection(window) && correction.exits === undefined) {
      throw createError({ statusCode: 400, statusMessage: "Enter the confirmed walk-out count." });
    }
    if (
      window.entryCount !== null &&
      (correction.entries !== window.entryCount || correction.alreadyIncluded)
    ) {
      throw createError({
        statusCode: 400,
        statusMessage: "This window already has a walk-in count.",
      });
    }
    if (window.exitCount !== null && correction.exits !== undefined) {
      throw createError({
        statusCode: 400,
        statusMessage: "This window already has a walk-out count.",
      });
    }
  }
  throw createError({
    statusCode: 409,
    statusMessage: "This window is no longer awaiting review.",
  });
});
