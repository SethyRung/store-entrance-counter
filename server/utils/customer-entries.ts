import { db } from "hub:db";
import { eq, sql } from "drizzle-orm";
import { dailyCustomerCounts } from "#server/db/schema";

export async function incrementDailyCustomerEntries(storeDate: string, delta: number) {
  if (!Number.isInteger(delta) || delta < 0) {
    throw new Error("Entry increment delta must be a non-negative integer.");
  }

  const [record] = await db
    .insert(dailyCustomerCounts)
    .values({ date: storeDate, entries: delta })
    .onConflictDoUpdate({
      target: dailyCustomerCounts.date,
      set: {
        entries: sql`${dailyCustomerCounts.entries} + ${delta}`,
        updatedAt: delta === 0 ? dailyCustomerCounts.updatedAt : sql`now()`,
      },
    })
    .returning();

  return record!;
}

export async function getDailyCustomerEntryCount(storeDate: string): Promise<number> {
  const [record] = await db
    .select({ entries: dailyCustomerCounts.entries })
    .from(dailyCustomerCounts)
    .where(eq(dailyCustomerCounts.date, storeDate))
    .limit(1);

  return record?.entries ?? 0;
}
