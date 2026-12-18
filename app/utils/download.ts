import type { AutomationLogEntry, CrossingEvent, SessionSummary } from "~~/shared/types/counter";
import { buildEventsCsv, buildSessionReportJson } from "~~/shared/utils/export";

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatExportStamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

export function exportEventsCsv(events: CrossingEvent[]) {
  downloadTextFile(
    `entrance-events-${formatExportStamp()}.csv`,
    buildEventsCsv(events),
    "text/csv;charset=utf-8",
  );
}

export function exportSessionReportJson(
  summary: SessionSummary,
  events: CrossingEvent[],
  logs: AutomationLogEntry[],
) {
  downloadTextFile(
    `entrance-report-${formatExportStamp()}.json`,
    buildSessionReportJson(summary, events, logs),
    "application/json",
  );
}
