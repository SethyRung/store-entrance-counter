import { expect, it } from "vitest";
import { TableTimeline } from "#server/utils/table-timeline";
import type { TableCheck, TableState } from "#shared/types/tables";

const MINUTE = 60_000;

/** One check per minute. Each string is a table's letters over time: o, d, c, or ? for unclear. */
function checks(tables: Record<string, string>, queue = ""): TableCheck[] {
  const states: Record<string, TableState> = { o: "occupied", d: "needs_cleaning", c: "clean" };
  const length = Math.max(...Object.values(tables).map((track) => track.length));
  return Array.from({ length }, (_, minute) => ({
    checkedAt: minute * MINUTE,
    readings: [
      ...Object.entries(tables).map(([zoneId, track]) => {
        const state = states[track[minute]!] ?? null;
        return { kind: "table" as const, zoneId, state, people: state === "occupied" ? 2 : 0 };
      }),
      ...(queue
        ? [{ kind: "queue" as const, zoneId: "q", people: Number(queue[minute] ?? 0) }]
        : []),
    ],
  }));
}

it("changes state after two matching checks, dated from the first", () => {
  const timeline = new TableTimeline(checks({ t1: "oood" }));
  expect(timeline.table("t1", 3 * MINUTE)).toEqual({
    state: "occupied",
    since: 0,
    sinceExact: false,
    people: 2,
  });

  timeline.apply({ ...checks({ t1: "d" })[0]!, checkedAt: 4 * MINUTE });
  expect(timeline.table("t1", 4 * MINUTE)).toEqual({
    state: "needs_cleaning",
    since: 3 * MINUTE,
    sinceExact: true,
    people: null,
  });
});

it("measures cleaning from the first dirty check to the first clean one", () => {
  const timeline = new TableTimeline(checks({ t1: "oodddcc", t2: "ooddcdd?dcc" }));
  expect(timeline.stats()).toMatchObject({
    cleanedCount: 2,
    averageCleanMs: 5 * MINUTE,
    longestCleanMs: 7 * MINUTE,
  });
});

it("ignores cleaning times without a seen start or a clean end", () => {
  const alreadyDirty = checks({ t1: "dddcc" });
  const reseated = checks({ t1: "ooddoocc" });
  for (const track of [alreadyDirty, reseated]) {
    expect(new TableTimeline(track).stats()).toMatchObject({
      cleanedCount: 0,
      averageCleanMs: null,
      longestCleanMs: null,
    });
  }
});

it("forgets a table after a gap in usable readings", () => {
  const timeline = new TableTimeline(checks({ t1: "oodd" }));
  expect(timeline.table("t1", 8 * MINUTE)?.state).toBe("needs_cleaning");
  expect(timeline.table("t1", 8 * MINUTE + 1)).toBeNull();

  for (const check of checks({ t1: "cc" })) {
    timeline.apply({ ...check, checkedAt: check.checkedAt + 60 * MINUTE });
  }
  expect(timeline.table("t1", 61 * MINUTE)).toMatchObject({ state: "clean", sinceExact: false });
  expect(timeline.stats().cleanedCount).toBe(0);

  expect(new TableTimeline(checks({ t1: "oo??????" })).table("t1", 7 * MINUTE)).toBeNull();
});

it("counts queued time once however many tables are dirty, and skips gaps", () => {
  const timeline = new TableTimeline(checks({ t1: "ddddd", t2: "ddddd" }, "33303"));
  // Dirty is confirmed at minute 1; the queue is empty from minute 3 to 4.
  expect(timeline.stats().dirtyWhileQueuedMs).toBe(2 * MINUTE);
  expect(timeline.queuePeople(4 * MINUTE)).toBe(3);

  timeline.apply({ checkedAt: 60 * MINUTE, readings: [] });
  expect(timeline.stats().dirtyWhileQueuedMs).toBe(2 * MINUTE);
  expect(timeline.queuePeople(60 * MINUTE)).toBeNull();
});
