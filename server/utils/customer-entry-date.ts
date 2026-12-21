import { z } from "zod";

export const customerEntryDate = z.iso.date().refine((date) => date >= "0001-01-01");

export function formatStoreDate(date: Date, timeZone: string): string {
  const formatWith = (tz: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((part) => part.type === "year")?.value ?? "1970";
    const month = parts.find((part) => part.type === "month")?.value ?? "01";
    const day = parts.find((part) => part.type === "day")?.value ?? "01";
    return `${year}-${month}-${day}`;
  };

  try {
    return formatWith(timeZone);
  } catch {
    return formatWith("UTC");
  }
}
