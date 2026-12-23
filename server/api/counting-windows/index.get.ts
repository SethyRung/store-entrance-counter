import { db } from "hub:db";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getValidatedQuery } from "h3";
import { z } from "zod";
import type { CountingWindowsPage } from "#shared/types/counter";
import { countingWindows } from "#server/db/schema";
import { pendingWindowReview } from "#server/utils/counting-windows";
import { customerEntryDate } from "#server/utils/customer-entry-date";
import { defineAdminApiHandler } from "#server/utils/response";

const querySchema = z
  .strictObject({
    from: customerEntryDate.optional(),
    to: customerEntryDate.optional(),
    status: z.enum([...countingWindows.status.enumValues, "needs-review"]).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    message: "The start date must be on or before the end date.",
    path: ["to"],
  });

export default defineAdminApiHandler(async (event): Promise<CountingWindowsPage> => {
  const { from, to, status, limit, offset } = await getValidatedQuery(event, (input) =>
    querySchema.parse(input),
  );
  const whereClause = and(
    from ? gte(countingWindows.storeDate, from) : undefined,
    to ? lte(countingWindows.storeDate, to) : undefined,
    status === "needs-review" ? pendingWindowReview : status && eq(countingWindows.status, status),
  );

  const [countResult, rows] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(countingWindows)
      .where(whereClause),
    db
      .select()
      .from(countingWindows)
      .where(whereClause)
      .orderBy(desc(countingWindows.windowStart), desc(countingWindows.id))
      .limit(limit)
      .offset(offset),
  ]);

  const total = Number(countResult[0]?.total ?? 0);

  return {
    items: rows.map((row) => ({
      ...row,
      windowStart: row.windowStart.toISOString(),
      windowEnd: row.windowEnd.toISOString(),
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    })),
    total,
    hasMore: offset + rows.length < total,
  };
});
