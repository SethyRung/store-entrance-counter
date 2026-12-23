import { db } from "hub:db";
import { and, eq, sql } from "drizzle-orm";
import { createError, getRequestHeader, getValidatedRouterParams, readValidatedBody } from "h3";
import { z } from "zod";
import { dailyCustomerCounts } from "#server/db/schema";
import { getActiveCctvWorker } from "#server/utils/cctv-worker";
import { customerEntryDate } from "#server/utils/customer-entry-date";
import { defineAdminApiHandler } from "#server/utils/response";

const params = z.object({ date: customerEntryDate });
const body = z.strictObject({
  entries: z.int32().nonnegative(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

export default defineAdminApiHandler(async (event) => {
  const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw createError({ statusCode: 415, statusMessage: "Send the daily entry total as JSON." });
  }

  const { date } = await getValidatedRouterParams(event, (input) => params.parse(input));
  const { entries, expectedUpdatedAt } = await readValidatedBody(event, (input) =>
    body.parse(input),
  );

  let record: typeof dailyCustomerCounts.$inferSelect | undefined;

  if (expectedUpdatedAt === null) {
    [record] = await db
      .insert(dailyCustomerCounts)
      .values({ date, entries })
      .onConflictDoNothing({ target: dailyCustomerCounts.date })
      .returning();
    if (!record) {
      throw createError({ statusCode: 409, statusMessage: "Daily entry total already exists." });
    }
  } else if (typeof expectedUpdatedAt === "string") {
    [record] = await db
      .update(dailyCustomerCounts)
      .set({
        entries,
        updatedAt: sql`CASE WHEN ${dailyCustomerCounts.entries} IS DISTINCT FROM ${entries} THEN now() ELSE ${dailyCustomerCounts.updatedAt} END`,
      })
      .where(
        and(
          eq(dailyCustomerCounts.date, date),
          sql`date_trunc('milliseconds', ${dailyCustomerCounts.updatedAt}) = date_trunc('milliseconds', ${expectedUpdatedAt}::timestamptz)`,
        ),
      )
      .returning();
    if (!record) {
      throw createError({
        statusCode: 409,
        statusMessage: "Daily entry total was modified by another request.",
      });
    }
  } else {
    [record] = await db
      .insert(dailyCustomerCounts)
      .values({ date, entries })
      .onConflictDoUpdate({
        target: dailyCustomerCounts.date,
        set: {
          entries,
          updatedAt: sql`CASE WHEN ${dailyCustomerCounts.entries} IS DISTINCT FROM excluded.entries THEN now() ELSE ${dailyCustomerCounts.updatedAt} END`,
        },
      })
      .returning();
  }

  if (record) {
    getActiveCctvWorker()?.notifyDailyEntryUpdated(record.date, record.entries);
  }
  return record;
});
