import { randomUUID } from "node:crypto";
import { db } from "hub:db";
import { asc, eq } from "drizzle-orm";
import type { TableCheck } from "#shared/types/tables";
import { tableChecks } from "#server/db/schema";

export async function saveTableCheck(storeDate: string, { checkedAt, readings }: TableCheck) {
  await db
    .insert(tableChecks)
    .values({ id: randomUUID(), storeDate, checkedAt: new Date(checkedAt), readings });
}

export async function listTableChecks(storeDate: string): Promise<TableCheck[]> {
  const rows = await db
    .select({ checkedAt: tableChecks.checkedAt, readings: tableChecks.readings })
    .from(tableChecks)
    .where(eq(tableChecks.storeDate, storeDate))
    .orderBy(asc(tableChecks.checkedAt));
  return rows.map(({ checkedAt, readings }) => ({ checkedAt: checkedAt.getTime(), readings }));
}
