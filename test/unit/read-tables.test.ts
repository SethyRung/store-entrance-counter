import { beforeEach, expect, it, vi } from "vitest";
import { createTableReader } from "#server/utils/read-tables";
import type { TableZone } from "#shared/types/tables";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    decisions = { create: decide };
  },
}));

beforeEach(() => {
  decide.mockReset();
});

const area = { box: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } };
const zones: TableZone[] = [
  { id: "z1", name: "Table 1", kind: "table", area },
  { id: "z2", name: "Window", kind: "table", area },
  { id: "zq", name: "Queue", kind: "queue", area: { box: { ...area.box, x: -0.1 } } },
];
const input = {
  cameraLabel: "Dining",
  frame: Buffer.from("live"),
  referenceImage: "data:image/jpeg;base64,cmVm",
  zones,
};
const score = (level: number) => ({
  type: "score",
  confidence: 0.9,
  probabilities: { [level]: 0.9, "0": 0.1 },
});
const choice = (value: string, confidence = 0.9) => ({ type: "choice", choice: value, confidence });

it("asks about every zone and keeps unclear answers empty", async () => {
  decide.mockResolvedValue({
    answers: {
      state_0: choice("occupied"),
      people_0: score(2),
      state_1: choice("needs_cleaning", 0.55),
      people_1: { type: "score", confidence: 0.9 },
      people_2: score(4),
    },
  });
  const readings = await createTableReader({ geminiApiKey: " key " }).readTables!(input);

  expect(readings).toEqual([
    { kind: "table", zoneId: "z1", state: "occupied", people: 2 },
    { kind: "table", zoneId: "z2", state: null, people: null },
    { kind: "queue", zoneId: "zq", people: 4 },
  ]);
  const request = decide.mock.calls[0]![0];
  expect(Object.keys(request.questions)).toEqual([
    "state_0",
    "people_0",
    "state_1",
    "people_1",
    "people_2",
  ]);
  expect(request.input[0].text).toContain('Table "Window": box [x=0.10, y=0.20, w=0.30, h=0.40].');
  expect(request.input[0].text.match(/reaches past the frame edge/g)).toHaveLength(1);
  // The live frame comes last, after the reference picture.
  expect(
    request.input.flatMap((block: { type: string; data?: string }) =>
      block.type === "image" ? Buffer.from(block.data!, "base64").toString() : [],
    ),
  ).toEqual(["ref", "live"]);
});

it("fails when every answer is malformed but accepts unsure ones", async () => {
  const read = createTableReader({ geminiApiKey: "key" }).readTables!;
  const table = { ...input, zones: [zones[0]!] };
  decide.mockResolvedValueOnce({
    answers: { state_0: choice("on fire"), people_0: { type: "score", confidence: 0.9 } },
  });
  await expect(read(table)).rejects.toMatchObject({ statusCode: 502 });

  decide.mockResolvedValueOnce({ answers: { state_0: choice("clean", 0.4) } });
  await expect(read(table)).resolves.toEqual([
    { kind: "table", zoneId: "z1", state: null, people: null },
  ]);
});

it("fails when nothing was answered and is unavailable without a key", async () => {
  decide.mockResolvedValue({ answers: {} });
  await expect(createTableReader({ geminiApiKey: "key" }).readTables!(input)).rejects.toMatchObject(
    { statusCode: 502 },
  );
  expect(createTableReader({}).readTables).toBeUndefined();
});
