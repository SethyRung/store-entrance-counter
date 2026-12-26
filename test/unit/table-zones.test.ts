import { expect, it } from "vitest";
import { applyTableZoneDrawing, createTableZoneDraft, moveTableLabel } from "~/utils/table-zones";

it("suggests a free name, ignoring case and spaces", () => {
  const name = (kind: "table" | "queue", used: string[]) => createTableZoneDraft(kind, used).name;
  expect(name("table", [])).toBe("Table 1");
  expect(name("table", ["table 1", " Table 2 "])).toBe("Table 3");
  expect(name("queue", ["Table 1"])).toBe("Queue");
  expect(name("queue", ["queue"])).toBe("Queue 1");
});

it("keeps only drawn zones and trims their names", () => {
  const area = { box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } };
  const drafts = [
    { id: "a", name: " Window ", kind: "table" as const },
    { id: "b", name: "Not drawn", kind: "table" as const },
  ];
  expect(applyTableZoneDrawing(drafts, { a: area, b: null })).toEqual([
    { id: "a", name: "Window", kind: "table", area },
  ]);
});

it("moves a label with the pointer and keeps it inside the picture", () => {
  const frame = { width: 600, height: 400 };
  const from = { x: 0.5, y: 0.5 };
  expect(moveTableLabel(from, 50, -40, frame, 100)).toEqual({ x: 0.6, y: 0.4 });
  expect(moveTableLabel(from, -900, 900, frame, 100)).toEqual({ x: 0, y: 0.94 });
});
