import { db } from "hub:db";
import { and, asc, gte, lte } from "drizzle-orm";
import { getValidatedQuery } from "h3";
import { z } from "zod";
import { dailyCustomerCounts } from "#server/db/schema";
import { customerEntryDate } from "#server/utils/customer-entry-date";
import { defineAdminApiHandler } from "#server/utils/response";

const range = z
  .strictObject({ from: customerEntryDate.optional(), to: customerEntryDate.optional() })
  .refine(({ from, to }) => !from || !to || from <= to, {
    message: "The start date must be on or before the end date.",
    path: ["to"],
  });

export default defineAdminApiHandler(async (event) => {
  const { from, to } = await getValidatedQuery(event, (input) => range.parse(input));
  return db
    .select()
    .from(dailyCustomerCounts)
    .where(
      and(
        from ? gte(dailyCustomerCounts.date, from) : undefined,
        to ? lte(dailyCustomerCounts.date, to) : undefined,
      ),
    )
    .orderBy(asc(dailyCustomerCounts.date));
});
