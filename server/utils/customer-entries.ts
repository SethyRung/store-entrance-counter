import { db } from "hub:db";
import { eq } from "drizzle-orm";
import { dailyCustomerCounts } from "#server/db/schema";

export async function getDailyCustomerEntryCount(storeDate: string): Promise<number> {
  const [record] = await db
    .select({ entries: dailyCustomerCounts.entries })
    .from(dailyCustomerCounts)
    .where(eq(dailyCustomerCounts.date, storeDate))
    .limit(1);

  return record?.entries ?? 0;
}
