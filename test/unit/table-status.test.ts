import { expect, it } from "vitest";
import { formatDurationMs, tableAlert, tableZoneAge, tableZoneText } from "~/utils/table-status";
import type { TableZoneStatus } from "#shared/types/tables";

function zone(patch: Partial<TableZoneStatus>): TableZoneStatus {
  return {
    id: "z",
    name: "Table 1",
    kind: "table",
    area: { box: { x: 0, y: 0, width: 1, height: 1 } },
    cameraId: "cam",
    state: null,
    since: null,
    sinceExact: true,
    people: null,
    ...patch,
  };
}

const dirty = zone({ state: "needs_cleaning", since: 0 });
const queue = (people: number | null) => zone({ kind: "queue", name: "Queue", people });

it("alerts only when a dirty table keeps people waiting", () => {
  expect(tableAlert([dirty, zone({ ...dirty, name: "Table 4" }), queue(4)])).toEqual({
    title: "Clean Table 1, Table 4",
    description: "4 people waiting",
  });
  expect(tableAlert([dirty, queue(0)])).toBeNull();
  expect(tableAlert([dirty, queue(null)])).toBeNull();
  expect(tableAlert([zone({ state: "clean" }), queue(4)])).toBeNull();
});

it("labels states, people, and ages", () => {
  expect(tableZoneText(zone({ state: "occupied", people: 1 }))).toBe("1 person");
  expect(tableZoneText(zone({ state: "occupied", people: null }))).toBe("Occupied");
  expect(tableZoneText(queue(20))).toBe("20+ people");
  expect(tableZoneText(zone({}))).toBe("Unknown");
  expect(tableZoneAge(dirty, 6 * 60_000)).toBe("6 min");
  expect(tableZoneAge({ ...dirty, sinceExact: false }, 6 * 60_000)).toBe("6 min+");
  expect(tableZoneAge(zone({}), 6 * 60_000)).toBeNull();
  expect(formatDurationMs(30_000)).toBe("<1 min");
  expect(formatDurationMs(125 * 60_000)).toBe("2 h 5 min");
});
