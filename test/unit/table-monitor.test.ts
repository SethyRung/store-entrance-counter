import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CctvCamera } from "#server/utils/cctv-camera";
import { CctvWorker, type CountingSession } from "#server/utils/cctv-worker";
import type { TableFrameInput } from "#server/utils/read-tables";
import type { TableState, TableZone, ZoneReading } from "#shared/types/tables";
import { DEFAULT_COUNTING_CONFIG, normalizeCameraMetadata } from "#shared/utils/settings";

const client = new PGlite();
const db = drizzle({ client });
vi.mock("hub:db", () => ({ db }));

const START = Date.UTC(2026, 11, 20, 10);
const area = { box: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } };
const table: TableZone = { id: "t1", name: "Table 1", kind: "table", area };
const patio: TableZone = { id: "t2", name: "Table 2", kind: "table", area };
const queue: TableZone = { id: "q", name: "Queue", kind: "queue", area };

let persistence: import("#server/utils/table-monitor").TableCheckPersistence;
let worker: CctvWorker | undefined;
let session: CountingSession;

beforeAll(async () => {
  const migration = new URL(
    "../../server/db/migrations/postgresql/0006_parched_exiles.sql",
    import.meta.url,
  );
  await client.exec(await readFile(migration, "utf8"));
  const { saveTableCheck, listTableChecks } = await import("#server/utils/table-checks");
  persistence = { save: saveTableCheck, list: listTableChecks };
});

beforeEach(async () => {
  // PGlite needs real timers, so only the clock and the worker's interval are faked.
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(START);
  session = { state: "stopped", cameraId: null };
  await client.exec("DELETE FROM table_checks");
});

afterEach(() => {
  worker?.close();
  worker = undefined;
  vi.useRealTimers();
});

afterAll(() => client.close());

type ReadTables = (input: TableFrameInput) => Promise<ZoneReading[]>;

function startWorker(
  readTables: ReadTables | undefined,
  cameraZones: Record<string, TableZone[]> = { dining: [table, queue] },
  countEntrance = false,
) {
  const cameras = new Map(
    Object.entries(cameraZones).map(([id, tableZones]) => {
      const camera = new CctvCamera(async function* () {});
      // Jumping between checks would otherwise look like a stalled camera and drop the frame.
      vi.spyOn(camera, "tick").mockImplementation(() => {});
      const metadata = normalizeCameraMetadata({
        doorGeometry: countEntrance
          ? {
              box: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
              arrow: { fromX: 0.3, fromY: 0.7, toX: 0.3, toY: 0.4 },
            }
          : null,
        tableZones,
      });
      return [id, { id, label: id, camera, metadata }];
    }),
  );
  worker = new CctvWorker({
    cameras,
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG }),
    counter: {},
    tableReader: { readTables },
    tableChecks: persistence,
    load: async () => session,
    save: async (next) => {
      session = next;
    },
  });
  return cameras;
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

// `vi.waitFor` would advance the faked clock.
async function until(isDone: () => boolean) {
  for (let i = 0; i < 500 && !isDone(); i++) await settle();
  expect(isDone()).toBe(true);
}

async function runChecks(cameras: ReturnType<typeof startWorker>, count: number) {
  for (let i = 0; i < count; i++) {
    vi.setSystemTime(Date.now() + 29_750);
    for (const { camera } of cameras.values()) {
      camera.frame = { data: Buffer.from("frame"), capturedAt: Date.now() };
    }
    vi.advanceTimersByTime(250);
    const checkedAt = Date.now();
    await until(() => worker!.status().tables.lastCheckAt === checkedAt);
  }
}

it("tracks tables without entrance counting and restores the day after a restart", async () => {
  const states: TableState[] = ["occupied", "occupied", "needs_cleaning", "needs_cleaning"];
  const readTables = vi.fn<ReadTables>(async () => [
    { kind: "table", zoneId: "t1", state: states.shift() ?? "clean", people: 2 },
    { kind: "queue", zoneId: "q", people: 4 },
  ]);
  const cameras = startWorker(readTables);
  await settle();
  await worker!.control("start");
  await runChecks(cameras, 5);

  const { tables } = worker!.status();
  expect(tables.zones).toMatchObject([
    { id: "t1", cameraId: "dining", state: "needs_cleaning", since: START + 90_000, people: null },
    { id: "q", people: 4 },
  ]);
  await runChecks(cameras, 1);
  const before = worker!.status().tables;
  expect(before.stats).toEqual({
    cleanedCount: 1,
    averageCleanMs: 60_000,
    longestCleanMs: 60_000,
    dirtyWhileQueuedMs: 60_000,
  });

  worker!.close();
  startWorker(readTables);
  await until(() => worker!.status().tables.lastCheckAt !== null);
  expect(worker!.status().tables).toEqual(before);
});

it("keeps the other cameras' readings when one fails", async () => {
  const readTables = vi.fn<ReadTables>(async ({ cameraLabel, zones }) => {
    if (cameraLabel === "patio") throw new Error("Gemini could not read the tables.");
    return zones.map(({ id }) => ({ kind: "table", zoneId: id, state: "clean", people: 0 }));
  });
  const cameras = startWorker(readTables, { dining: [table], patio: [patio], entrance: [] });
  await settle();
  await worker!.control("start");
  await runChecks(cameras, 2);

  expect(readTables).toHaveBeenCalledTimes(4);
  expect(worker!.status().tables).toMatchObject({
    error: "patio: Gemini could not read the tables.",
    zones: [
      { id: "t1", state: "clean" },
      { id: "t2", state: null },
    ],
  });
});

it("saves a check that finishes after midnight without bringing back the previous day", async () => {
  let finish = (_readings: ZoneReading[]) => {};
  const readTables = vi.fn<ReadTables>(() => new Promise((resolve) => (finish = resolve)));
  const cameras = startWorker(readTables);
  await settle();
  await worker!.control("start");
  const beforeMidnight = Date.UTC(2026, 11, 20, 23, 59, 58);
  vi.setSystemTime(beforeMidnight);
  for (const { camera } of cameras.values()) {
    camera.frame = { data: Buffer.from("frame"), capturedAt: beforeMidnight };
  }
  vi.advanceTimersByTime(250);
  await until(() => readTables.mock.calls.length === 1);

  vi.setSystemTime(Date.UTC(2026, 11, 21, 0, 0, 1));
  await persistence.save("2026-12-21", { checkedAt: Date.now(), readings: [] });
  await worker!.reload(() => {});
  const today = worker!.status().tables.lastCheckAt;
  expect(today).toBe(Date.UTC(2026, 11, 21, 0, 0, 1));

  finish([{ kind: "table", zoneId: "t1", state: "clean", people: 0 }]);
  await settle();
  await expect(persistence.list("2026-12-20")).resolves.toHaveLength(1);
  expect(worker!.status().tables.lastCheckAt).toBe(today);
});

it("reports a missing frame, resets at store midnight, and needs a camera and a key", async () => {
  const readTables = vi.fn<ReadTables>(async () => [
    { kind: "table", zoneId: "t1", state: "clean", people: 0 },
  ]);
  const cameras = startWorker(readTables);
  await settle();
  await worker!.control("start");
  await runChecks(cameras, 2);
  expect(worker!.status().tables.zones[0]?.state).toBe("clean");

  for (const { camera } of cameras.values()) camera.frame = undefined;
  vi.setSystemTime(Date.now() + 30_000);
  vi.advanceTimersByTime(250);
  await settle();
  expect(worker!.status().tables.error).toMatch(/No live camera frame/);

  vi.setSystemTime(Date.UTC(2026, 11, 21, 0, 0, 1));
  expect(worker!.status().tables).toMatchObject({
    lastCheckAt: null,
    zones: [{ state: null }, {}],
  });
  worker!.close();

  session = { state: "stopped", cameraId: null };
  startWorker(readTables, { dining: [] });
  await settle();
  await expect(worker!.control("start")).rejects.toMatchObject({
    statusMessage: "No cameras are set up for monitoring.",
  });
  worker!.close();

  startWorker(undefined);
  await settle();
  await expect(worker!.control("start")).rejects.toMatchObject({
    statusMessage: "Gemini API key is not configured.",
  });
});
