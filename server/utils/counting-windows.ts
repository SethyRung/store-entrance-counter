import { db } from "hub:db";
import { and, eq, gt, sql } from "drizzle-orm";
import { countingWindows, dailyCustomerCounts } from "#server/db/schema";
import type { ScoredWindowPatch } from "#server/utils/scoring-queue";

export async function completeCountingWindow(id: string, patch: ScoredWindowPatch) {
  const entries = patch.entryCount ?? 0;
  // The Neon HTTP driver needs a single statement for this conditional write.
  const applied = db.$with("applied_window").as(
    db
      .update(countingWindows)
      .set({ ...patch, status: "scored", completedAt: new Date(patch.completedAt) })
      .where(and(eq(countingWindows.id, id), eq(countingWindows.status, "scoring")))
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
