import { db } from "hub:db";
import { and, desc, gte, lte, sql } from "drizzle-orm";
import { getValidatedQuery } from "h3";
import { z } from "zod";
import type { CountingWindowsPage } from "../../../shared/types/counter";
import { countingWindows } from "../../db/schema";
import { customerEntryDate } from "../../utils/customer-entry-date";
import { defineAdminApiHandler } from "../../utils/response";

const querySchema = z
  .strictObject({
    from: customerEntryDate.optional(),
    to: customerEntryDate.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    message: "The start date must be on or before the end date.",
    path: ["to"],
  });

export default defineAdminApiHandler(async (event): Promise<CountingWindowsPage> => {
  const { from, to, limit, offset } = await getValidatedQuery(event, (input) =>
    querySchema.parse(input),
  );
  const whereClause = and(
    from ? gte(countingWindows.storeDate, from) : undefined,
    to ? lte(countingWindows.storeDate, to) : undefined,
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
      .orderBy(desc(countingWindows.windowStart))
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
