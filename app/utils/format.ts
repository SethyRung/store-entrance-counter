import type { CountingWindowRecord, DailyCustomerEntry } from "#shared/types/counter";
import { MAX_ENTRANCE_WINDOW_COUNT } from "#shared/utils/settings";

const relativeUnits: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000],
  ["month", 2592000],
  ["week", 604800],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
];

export function formatCompact(n: number): string {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatWindowTraffic(
  window: Pick<
    CountingWindowRecord,
    "entryCount" | "exitCount" | "overLimit" | "exitOverLimit" | "correction"
  >,
): string {
  const entries = window.entryCount ?? window.correction?.entries;
  const exits = window.exitCount ?? window.correction?.exits;
  const walkIns =
    entries != null
      ? formatNumber(entries)
      : window.overLimit
        ? `>${MAX_ENTRANCE_WINDOW_COUNT}`
        : "—";
  const walkOuts =
    exits != null
      ? formatNumber(exits)
      : window.exitOverLimit
        ? `>${MAX_ENTRANCE_WINDOW_COUNT}`
        : "—";
  return `${walkIns} in · ${walkOuts} out`;
}

export function formatRelativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "Never";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Never";

  const diffSec = Math.round((then - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return "just now";

  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, seconds] of relativeUnits) {
    if (abs >= seconds) return rtf.format(Math.round(diffSec / seconds), unit);
  }
  return "just now";
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatPercent(value: number): string {
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

export function formatLocalDate(date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shiftLocalDate(daysOffset: number, base = new Date()): string {
  const shifted = new Date(base.getFullYear(), base.getMonth(), base.getDate() + daysOffset);
  return formatLocalDate(shifted);
}

export function formatCalendarDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return isoDate;
  }
  const formatted = date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const weekday = date.toLocaleDateString("en-US", { weekday: "short" });
  return `${formatted} (${weekday})`;
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value);
  // Neutralize spreadsheet formulas when CSV is opened in Excel/Sheets.
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function buildEntriesCsv(rows: readonly DailyCustomerEntry[]): string {
  const header = "date,entries,updated_at";
  if (rows.length === 0) return `${header}\n`;
  const lines = rows.map((row) =>
    [escapeCsvCell(row.date), escapeCsvCell(row.entries), escapeCsvCell(row.updatedAt)].join(","),
  );
  return `${header}\n${lines.join("\n")}\n`;
}
