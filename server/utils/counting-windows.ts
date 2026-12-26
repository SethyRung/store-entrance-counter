import { db } from "hub:db";
import { and, asc, eq, gt, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { countingWindows, dailyCustomerCounts, orderChecks } from "#server/db/schema";
import { summarizeTraffic, type DailyTraffic } from "#server/utils/daily-traffic";
import type { ScoredWindowPatch } from "#server/utils/entrance-monitor";
import type { CountingWindowCorrection } from "#shared/types/counter";
import { REVIEWABLE_WINDOW_STATUSES } from "#shared/utils/counting-window-review";

export const pendingWindowReview = and(
  isNull(countingWindows.correction),
  or(
    inArray(countingWindows.status, REVIEWABLE_WINDOW_STATUSES),
    and(
      eq(countingWindows.status, "scored"),
      or(
        eq(countingWindows.overLimit, true),
        eq(countingWindows.exitOverLimit, true),
        isNotNull(countingWindows.errorMessage),
      ),
    ),
  ),
);

export async function getDailyTraffic(storeDate: string): Promise<DailyTraffic> {
  const [windows, orders] = await Promise.all([
    db
      .select({
        start: countingWindows.windowStart,
        end: countingWindows.windowEnd,
        status: countingWindows.status,
        entries: countingWindows.entryCount,
        exits: countingWindows.exitCount,
        correction: countingWindows.correction,
      })
      .from(countingWindows)
      .where(eq(countingWindows.storeDate, storeDate))
      .orderBy(asc(countingWindows.windowStart), asc(countingWindows.id)),
    db
      .select({
        start: orderChecks.windowStart,
        end: orderChecks.windowEnd,
        orders: orderChecks.orders,
        people: orderChecks.people,
      })
      .from(orderChecks)
      .where(eq(orderChecks.storeDate, storeDate))
      .orderBy(asc(orderChecks.windowStart), asc(orderChecks.id)),
  ]);
  return summarizeTraffic(
    windows.map(({ start, end, status, entries, exits, correction }) => ({
      startMs: start.getTime(),
      endMs: end.getTime(),
      entries: entries ?? correction?.entries ?? null,
      exits: exits ?? correction?.exits ?? null,
      pending: status === "scoring",
    })),
    orders.map(({ start, end, ...count }) => ({
      startMs: start.getTime(),
      endMs: end.getTime(),
      ...count,
    })),
  );
}

async function applyWindowEntries(
  id: string,
  eligible: SQL | undefined,
  patch: PgUpdateSetSource<typeof countingWindows>,
  entries: number | SQL,
) {
  // The Neon HTTP driver needs a single statement for this conditional write.
  const applied = db.$with("applied_window").as(
    db
      .update(countingWindows)
      .set(patch)
      .where(and(eq(countingWindows.id, id), eligible))
      .returning({
        storeDate: countingWindows.storeDate,
        entries: sql<number>`${entries}::integer`.as("entries"),
      }),
  );
  const totals = db.$with("updated_total").as(
    db
      .insert(dailyCustomerCounts)
      .select(
        db
          .select({
            date: applied.storeDate,
            entries: applied.entries,
            updatedAt: sql`now()`.as("updated_at"),
          })
          .from(applied)
          .where(gt(applied.entries, 0)),
      )
      .onConflictDoUpdate({
        target: dailyCustomerCounts.date,
        set: {
          entries: sql`${dailyCustomerCounts.entries} + excluded.entries`,
          updatedAt: sql`now()`,
        },
      })
      .returning({ date: dailyCustomerCounts.date, entries: dailyCustomerCounts.entries }),
  );
  const [result] = await db
    .with(applied, totals)
    .select({ storeDate: applied.storeDate, dailyTotal: totals.entries })
    .from(applied)
    .leftJoin(totals, eq(totals.date, applied.storeDate));

  return result;
}

export function completeCountingWindow(id: string, patch: ScoredWindowPatch) {
  return applyWindowEntries(
    id,
    eq(countingWindows.status, "scoring"),
    { ...patch, status: "scored", completedAt: new Date(patch.completedAt) },
    patch.entryCount ?? 0,
  );
}

export function correctCountingWindow(id: string, correction: CountingWindowCorrection) {
  const missingWalkOuts = and(
    isNull(countingWindows.exitCount),
    or(
      eq(countingWindows.exitOverLimit, true),
      and(eq(countingWindows.status, "scored"), isNotNull(countingWindows.errorMessage)),
    ),
  );
  return applyWindowEntries(
    id,
    and(
      pendingWindowReview,
      or(
        isNull(countingWindows.entryCount),
        correction.alreadyIncluded ? undefined : eq(countingWindows.entryCount, correction.entries),
      ),
      correction.exits === undefined
        ? sql`${missingWalkOuts} IS NOT TRUE`
        : isNull(countingWindows.exitCount),
    ),
    { correction },
    correction.alreadyIncluded
      ? 0
      : sql`case when ${countingWindows.entryCount} is null then ${correction.entries}::integer else 0 end`,
  );
}
