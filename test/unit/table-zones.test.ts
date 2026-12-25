import { expect, it } from "vitest";
import { applyTableZoneDrawing, createTableZoneDraft } from "~/utils/table-zones";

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
