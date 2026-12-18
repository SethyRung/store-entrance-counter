import type { AutomationLogEntry, CrossingEvent, SessionSummary } from "../types/counter";

export function formatTimestamp(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildEventsCsv(events: CrossingEvent[]): string {
  const headers = [
    "id",
    "video_name",
    "window_start_sec",
    "window_end_sec",
    "entries",
    "exits",
    "occupancy_after",
    "entry_confidence",
    "exit_confidence",
    "doorway_activity_prob",
    "crowd_surge_prob",
    "camera_issue_prob",
    "needs_review",
    "review_status",
    "review_reasons",
    "latency_ms",
    "input_tokens",
    "model",
    "captured_at",
  ];

  const rows = events.map((e) =>
    [
      e.id,
      e.videoName,
      e.windowStartSec.toFixed(2),
      e.windowEndSec.toFixed(2),
      e.entries,
      e.exits,
      e.occupancyAfter,
      e.entryConfidence.toFixed(3),
      e.exitConfidence.toFixed(3),
      e.doorwayActivityProb.toFixed(3),
      e.crowdSurgeProb.toFixed(3),
      e.cameraIssueProb.toFixed(3),
      e.needsReview,
      e.reviewStatus,
      e.reviewReasons.join(" | "),
      e.latencyMs,
      e.inputTokens,
      e.model,
      e.capturedAt,
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return [headers.join(","), ...rows].join("\n");
}

export function buildSessionReportJson(
  summary: SessionSummary,
  events: CrossingEvent[],
  automationLogs: AutomationLogEntry[],
): string {
  const sanitizedEvents = events.map(({ thumbnailDataUrl: _thumb, ...rest }) => rest);
  return JSON.stringify(
    {
      summary,
      events: sanitizedEvents,
      automationLogs,
    },
    null,
    2,
  );
}
