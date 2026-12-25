import type { TableZoneStatus } from "#shared/types/tables";
import { MAX_ZONE_PEOPLE } from "#shared/utils/tables";

export type TableTone = "dirty" | "occupied" | "queue" | "clean" | "unknown";

export function formatPeople(count: number): string {
  const suffix = count >= MAX_ZONE_PEOPLE ? "+" : "";
  return `${count}${suffix} ${count === 1 ? "person" : "people"}`;
}

export function formatDurationMs(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function tableZoneTone({ kind, state, people }: TableZoneStatus): TableTone {
  if (kind === "queue") return people === null ? "unknown" : "queue";
  if (state === "needs_cleaning") return "dirty";
  return state ?? "unknown";
}

export function tableZoneText({ kind, state, people }: TableZoneStatus): string {
  if (kind === "queue") return people === null ? "Unknown" : formatPeople(people);
  if (state === "needs_cleaning") return "Needs cleaning";
  if (state === "clean") return "Clean";
  if (state === "occupied") return people ? formatPeople(people) : "Occupied";
  return "Unknown";
}

/** Null when the state is unknown. "+" marks a state that began before it was first seen. */
export function tableZoneAge(
  { state, since, sinceExact }: TableZoneStatus,
  now: number,
): string | null {
  if (!state || since === null) return null;
  const age = formatDurationMs(Math.max(0, now - since));
  return sinceExact || age.startsWith("<") ? age : `${age}+`;
}

export function tableAlert(zones: readonly TableZoneStatus[]) {
  const dirty = zones.filter((zone) => zone.state === "needs_cleaning");
  const waiting = zones.find((zone) => zone.kind === "queue")?.people ?? 0;
  if (!dirty.length || !waiting) return null;
  return {
    title: `Clean ${dirty.map((zone) => zone.name).join(", ")}`,
    description: `${formatPeople(waiting)} waiting`,
  };
}
