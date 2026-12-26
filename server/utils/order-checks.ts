import { randomUUID } from "node:crypto";
import { db } from "hub:db";
import { orderChecks } from "#server/db/schema";
import type { OrderCheck } from "#server/utils/daily-traffic";

export async function saveOrderCheck(
  storeDate: string,
  { startMs, endMs, orders, people }: OrderCheck,
) {
  await db.insert(orderChecks).values({
    id: randomUUID(),
    storeDate,
    windowStart: new Date(startMs),
    windowEnd: new Date(endMs),
    orders,
    people,
  });
}
