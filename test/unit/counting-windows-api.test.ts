import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createApp, createError, createRouter, toWebHandler } from "h3";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { countingWindows, dailyCustomerCounts } from "#server/db/schema";
import { ApiResponseCode } from "#shared/types/response";

const client = new PGlite();
const db = drizzle({ client });
const requireUserSession = vi.fn(async () => ({ user: { id: "u1", role: "admin" } }));
vi.mock("hub:db", () => ({ db }));

let handle: ReturnType<typeof toWebHandler>;
let completeCountingWindow: typeof import("#server/utils/counting-windows").completeCountingWindow;
let getDailyTraffic: typeof import("#server/utils/counting-windows").getDailyTraffic;

async function applyMigration(filename: string) {
  const path = new URL(`../../server/db/migrations/postgresql/${filename}`, import.meta.url);
  const content = await readFile(path, "utf8");
  for (const statement of content.split("--> statement-breakpoint")) {
    if (statement.trim()) await client.exec(statement);
  }
}

beforeAll(async () => {
  vi.stubGlobal("ApiResponseCode", ApiResponseCode);
  vi.stubGlobal("requireUserSession", requireUserSession);
  await applyMigration("0000_better-auth.sql");
  await applyMigration("0001_brainy_steve_rogers.sql");
  await applyMigration("0002_glossy_toro.sql");
  await applyMigration("0003_fair_vulture.sql");
  await applyMigration("0004_window_correction.sql");
  await client.exec('ALTER TABLE "counting_windows" ADD COLUMN "exit_count" integer');
  await applyMigration("0005_walk_out_counts.sql");
  await applyMigration("0005_walk_out_counts.sql");
  await applyMigration("0007_melodic_sandman.sql");
  ({ completeCountingWindow, getDailyTraffic } = await import("#server/utils/counting-windows"));
  const { default: listWindows } = await import("#server/api/counting-windows/index.get");
  const { default: correctWindow } =
    await import("#server/api/counting-windows/[id]/correction.put");
  const router = createRouter()
    .get("/api/counting-windows", listWindows)
    .put("/api/counting-windows/:id/correction", correctWindow);
  handle = toWebHandler(createApp().use(router));
});

beforeEach(async () => {
  requireUserSession.mockReset();
  requireUserSession.mockResolvedValue({ user: { id: "u1", role: "admin" } });
  await client.exec(
    "DELETE FROM counting_windows; DELETE FROM order_checks; DELETE FROM daily_customer_counts",
  );
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await client.close();
});

function request(query = "") {
  return handle(new Request(`http://localhost/api/counting-windows${query}`));
}

function correct(id: string, body: Record<string, unknown>) {
  return handle(
    new Request(`http://localhost/api/counting-windows/${id}/correction`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function windowFixture(id: string, status: typeof countingWindows.$inferSelect.status, hour = 10) {
  const windowStart = new Date(Date.UTC(2026, 11, 20, hour));
  return {
    id,
    status,
    storeDate: "2026-12-20",
    windowStart,
    windowEnd: new Date(windowStart.getTime() + 30_000),
    overlapSec: 0,
    cameraIds: [],
  };
}

it("lists counting windows in reverse chronological order with inclusive date filtering and pagination", async () => {
  await db.insert(countingWindows).values([
    {
      id: "w1",
      storeDate: "2026-12-19",
      windowStart: new Date("2026-12-19T10:00:00.000Z"),
      windowEnd: new Date("2026-12-19T10:00:08.000Z"),
      overlapSec: 1.5,
      cameraIds: ["cam_1"],
      status: "scored",
      hasEntry: true,
      hasEntryConfidence: 0.9,
      entryCount: 2,
      entryCountConfidence: 0.85,
      overLimit: false,
      overLimitConfidence: 0.99,
      probabilities: { "2": 0.85 },
      errorMessage: null,
      createdAt: new Date("2026-12-19T10:00:08.000Z"),
      completedAt: new Date("2026-12-19T10:00:10.000Z"),
    },
    {
      id: "w2",
      storeDate: "2026-12-20",
      windowStart: new Date("2026-12-20T11:00:00.000Z"),
      windowEnd: new Date("2026-12-20T11:00:08.000Z"),
      overlapSec: 1.5,
      cameraIds: ["cam_1", "cam_2"],
      status: "scored",
      hasEntry: false,
      hasEntryConfidence: 0.97,
      entryCount: 0,
      entryCountConfidence: 0.96,
      overLimit: false,
      overLimitConfidence: 0.99,
      probabilities: { "0": 0.96 },
      errorMessage: null,
      createdAt: new Date("2026-12-20T11:00:08.000Z"),
      completedAt: new Date("2026-12-20T11:00:09.500Z"),
    },
    {
      id: "w3",
      storeDate: "2026-12-21",
      windowStart: new Date("2026-12-21T09:00:00.000Z"),
      windowEnd: new Date("2026-12-21T09:00:08.000Z"),
      overlapSec: 1.5,
      cameraIds: [],
      status: "skipped",
      hasEntry: null,
      hasEntryConfidence: null,
      entryCount: null,
      entryCountConfidence: null,
      overLimit: null,
      overLimitConfidence: null,
      probabilities: null,
      errorMessage: "No live camera frames captured for window.",
      createdAt: new Date("2026-12-21T09:00:08.000Z"),
      completedAt: new Date("2026-12-21T09:00:08.000Z"),
    },
  ]);

  const allRes = await request();
  expect(allRes.status).toBe(200);
  const allData = (await allRes.json()).data;
  expect(allData.total).toBe(3);
  expect(allData.hasMore).toBe(false);
  expect(allData.items.map((w: { id: string }) => w.id)).toEqual(["w3", "w2", "w1"]);

  const rangedRes = await request("?from=2026-12-20&to=2026-12-20");
  expect(rangedRes.status).toBe(200);
  expect((await rangedRes.json()).data).toMatchObject({
    total: 1,
    hasMore: false,
    items: [
      {
        id: "w2",
        storeDate: "2026-12-20",
        cameraIds: ["cam_1", "cam_2"],
        status: "scored",
        entryCount: 0,
      },
    ],
  });

  const page1 = (await (await request("?limit=2&offset=0")).json()).data;
  expect(page1.total).toBe(3);
  expect(page1.hasMore).toBe(true);
  expect(page1.items.map((w: { id: string }) => w.id)).toEqual(["w3", "w2"]);

  const page2 = (await (await request("?limit=2&offset=2")).json()).data;
  expect(page2.total).toBe(3);
  expect(page2.hasMore).toBe(false);
  expect(page2.items.map((w: { id: string }) => w.id)).toEqual(["w1"]);
});

it("validates query parameters and enforces admin access", async () => {
  expect((await request("?from=2026-12-21&to=2026-12-20")).status).toBe(400);
  expect((await request("?limit=0")).status).toBe(400);
  expect((await request("?offset=-1")).status).toBe(400);
  expect((await request("?status=invalid")).status).toBe(400);
  expect((await request("?extra=1")).status).toBe(400);

  requireUserSession.mockRejectedValueOnce(createError({ statusCode: 403 }));
  expect((await request()).status).toBe(403);
});

it("filters the entire date range before counting matches and paginating", async () => {
  await db
    .insert(countingWindows)
    .values([
      windowFixture("older-error", "error", 8),
      windowFixture("older-skip", "skipped", 9),
      windowFixture("recent-error", "error", 10),
      { ...windowFixture("over-limit", "scored", 11), overLimit: true },
      windowFixture("recent-scored", "scored", 12),
    ]);

  const page = await (await request("?status=error&limit=1&offset=1")).json();
  expect(page.data).toMatchObject({ items: [{ id: "older-error" }], total: 2, hasMore: false });

  const queue = await (await request("?status=needs-review&from=2026-12-20&limit=1")).json();
  expect(queue.data).toMatchObject({ items: [{ id: "over-limit" }], total: 4, hasMore: true });
});

it("queues failed windows for review and adds their confirmed counts to the daily total", async () => {
  const failed = crypto.randomUUID();
  await db.insert(countingWindows).values({
    ...windowFixture(failed, "error"),
    errorMessage: "Gemini could not analyze the entrance video window.",
  });
  expect((await (await request("?status=needs-review")).json()).data.items).toMatchObject([
    { id: failed },
  ]);

  const correction = { entries: 4, exits: 1, reason: "Checked recorder", alreadyIncluded: false };
  expect((await correct(failed, correction)).status).toBe(200);
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 4 }]);
  expect(await getDailyTraffic("2026-12-20")).toMatchObject({ exits: 1, estimatedOccupancy: 3 });
  expect((await (await request("?status=needs-review")).json()).data.total).toBe(0);
});

it("commits scoring and its daily increment together and applies each window once", async () => {
  await db.insert(countingWindows).values(windowFixture("scoring-window", "scoring"));
  await db.insert(dailyCustomerCounts).values({ date: "2026-12-20", entries: 2_147_483_646 });
  const completedAt = "2026-12-20T10:01:00.000Z";

  await expect(
    completeCountingWindow("scoring-window", { entryCount: 2, completedAt }),
  ).rejects.toThrow();
  expect(await db.select().from(countingWindows)).toMatchObject([
    { status: "scoring", entryCount: null },
  ]);
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 2_147_483_646 }]);

  const results = await Promise.all([
    completeCountingWindow("scoring-window", { entryCount: 1, completedAt }),
    completeCountingWindow("scoring-window", { entryCount: 1, completedAt }),
  ]);
  expect(results.filter(Boolean)).toEqual([{ storeDate: "2026-12-20", dailyTotal: 2_147_483_647 }]);
  expect(await db.select().from(countingWindows)).toMatchObject([
    { status: "scored", entryCount: 1 },
  ]);
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 2_147_483_647 }]);
});

it("records a correction once, keeps its reason, and removes the window from the queue", async () => {
  const dropped = crypto.randomUUID();
  const overLimit = crypto.randomUUID();
  const scored = crypto.randomUUID();
  await db
    .insert(countingWindows)
    .values([
      windowFixture(dropped, "dropped"),
      { ...windowFixture(overLimit, "scored", 11), overLimit: true },
      windowFixture(scored, "scored", 12),
    ]);
  await db.insert(dailyCustomerCounts).values({ date: "2026-12-20", entries: 7 });
  const correction = {
    entries: 3,
    reason: " Checked against the recorder. ",
    alreadyIncluded: false,
  };

  requireUserSession.mockRejectedValueOnce(createError({ statusCode: 403 }));
  expect((await correct(dropped, correction)).status).toBe(403);
  expect((await correct(crypto.randomUUID(), correction)).status).toBe(404);
  expect((await correct(scored, correction)).status).toBe(409);
  expect((await correct(dropped, { ...correction, reason: " " })).status).toBe(400);
  expect((await correct(dropped, { ...correction, entries: -1 })).status).toBe(400);

  const responses = await Promise.all([correct(dropped, correction), correct(dropped, correction)]);
  expect(responses.map((res) => res.status)).toEqual([200, 200]);
  const [first, second] = await Promise.all(responses.map((res) => res.json()));
  expect(first.data).toEqual(second.data);
  expect(first.data).toMatchObject({
    entries: 3,
    reason: "Checked against the recorder.",
    reviewedBy: "u1",
  });
  expect((await correct(dropped, { ...correction, entries: 4 })).status).toBe(409);

  const review = await (await request("?status=needs-review")).json();
  expect(review.data).toMatchObject({ items: [{ id: overLimit }], total: 1 });
  expect(
    (await correct(overLimit, { ...correction, entries: 9, alreadyIncluded: true })).status,
  ).toBe(200);
  const empty = await (await request("?status=needs-review")).json();
  expect(empty.data).toMatchObject({ items: [], total: 0 });
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 10 }]);
  const history = await (await request("?status=dropped")).json();
  expect(history.data.items).toMatchObject([{ id: dropped, correction: first.data }]);
});

it("estimates occupancy from paired counts and adds reviewed walk-outs without counting walk-ins twice", async () => {
  const date = "2026-12-20";
  const overLimit = crypto.randomUUID();
  await db.insert(countingWindows).values([
    { ...windowFixture("legacy", "scored"), entryCount: 20 },
    windowFixture("first", "scoring"),
    windowFixture(overLimit, "scoring", 11),
    {
      ...windowFixture("another-day", "scored"),
      storeDate: "2026-12-21",
      entryCount: 1,
      exitCount: 5,
    },
  ]);
  const completedAt = "2026-12-20T11:01:00.000Z";
  expect(await getDailyTraffic(date)).toMatchObject({ exits: null, estimatedOccupancy: null });

  await completeCountingWindow("first", { entryCount: 8, exitCount: 3, completedAt });
  await completeCountingWindow(overLimit, {
    entryCount: 2,
    exitCount: null,
    exitOverLimit: true,
    completedAt,
  });

  expect(await getDailyTraffic(date)).toMatchObject({ exits: 3, estimatedOccupancy: 5 });
  expect(await getDailyTraffic("2026-12-21")).toMatchObject({ exits: 5, estimatedOccupancy: 0 });
  const queue = await (await request("?status=needs-review")).json();
  expect(queue.data.items).toMatchObject([{ id: overLimit, entryCount: 2, exitOverLimit: true }]);

  const correction = { entries: 2, reason: "Checked recorder", alreadyIncluded: false };
  expect((await correct(overLimit, correction)).status).toBe(400);
  expect((await correct(overLimit, { ...correction, entries: 99, exits: 35 })).status).toBe(400);
  expect(
    (await correct(overLimit, { ...correction, alreadyIncluded: true, exits: 35 })).status,
  ).toBe(400);
  await Promise.all([
    correct(overLimit, { ...correction, exits: 35 }),
    correct(overLimit, { ...correction, exits: 35 }),
  ]).then((responses) => expect(responses.map((res) => res.status)).toEqual([200, 200]));
  expect(await getDailyTraffic(date)).toMatchObject({ exits: 38, estimatedOccupancy: 0 });
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 10 }]);
});

it("fills missing directions and keeps scored counts in partial windows", async () => {
  const date = "2026-12-20";
  const missingEntries = crypto.randomUUID();
  const missingExits = crypto.randomUUID();
  const bothOverLimit = crypto.randomUUID();
  await db.insert(countingWindows).values([
    { ...windowFixture(missingEntries, "scored"), overLimit: true, exitCount: 2 },
    {
      ...windowFixture(missingExits, "scored", 11),
      entryCount: 0,
      errorMessage: "Gemini did not return a valid walk-out count.",
    },
    { ...windowFixture(bothOverLimit, "scored", 12), overLimit: true, exitOverLimit: true },
  ]);
  expect(await getDailyTraffic(date)).toMatchObject({ exits: 2, estimatedOccupancy: null });
  expect((await (await request("?status=needs-review")).json()).data.total).toBe(3);

  const correction = { entries: 7, reason: "Checked recorder", alreadyIncluded: false };
  expect((await correct(missingEntries, { ...correction, exits: 22 })).status).toBe(400);
  expect((await correct(missingEntries, correction)).status).toBe(200);
  expect(await getDailyTraffic(date)).toMatchObject({ exits: 2, estimatedOccupancy: 5 });

  expect((await correct(missingExits, { ...correction, entries: 0 })).status).toBe(400);
  expect((await correct(missingExits, { ...correction, entries: 0, exits: 2 })).status).toBe(200);
  expect((await correct(bothOverLimit, { ...correction, entries: 31 })).status).toBe(400);
  expect((await correct(bothOverLimit, { ...correction, entries: 31, exits: 32 })).status).toBe(
    200,
  );
  expect(await getDailyTraffic(date)).toMatchObject({ exits: 36, estimatedOccupancy: 2 });
  expect(await db.select().from(dailyCustomerCounts)).toMatchObject([{ entries: 38 }]);
  expect((await (await request("?status=needs-review")).json()).data.total).toBe(0);
});

it("floors occupancy after each window in capture order", async () => {
  await db.insert(countingWindows).values([
    { ...windowFixture("fourth", "scored", 13), entryCount: 3, exitCount: 0 },
    { ...windowFixture("first", "scored", 8), entryCount: 0, exitCount: 8 },
    { ...windowFixture("third", "scored", 12), entryCount: 0, exitCount: 6 },
    { ...windowFixture("second", "scored", 11), entryCount: 4, exitCount: 0 },
  ]);
  expect(await getDailyTraffic("2026-12-20")).toMatchObject({ exits: 14, estimatedOccupancy: 3 });
});

it("adds missed walk-ins from saved orders and drops them once the walk-ins are confirmed", async () => {
  const { saveOrderCheck } = await import("#server/utils/order-checks");
  const failed = crypto.randomUUID();
  const window = windowFixture(failed, "error", 11);
  await db
    .insert(countingWindows)
    .values([{ ...windowFixture("empty", "scored"), entryCount: 0, exitCount: 0 }, window]);
  await saveOrderCheck("2026-12-20", {
    startMs: window.windowStart.getTime(),
    endMs: window.windowEnd.getTime(),
    orders: 2,
    people: 4,
  });
  expect(await getDailyTraffic("2026-12-20")).toMatchObject({
    estimatedOccupancy: 4,
    missedWalkIns: 4,
    orders: { orders: 2, people: 4 },
  });

  expect(
    (await correct(failed, { entries: 4, exits: 0, reason: "Reviewed", alreadyIncluded: false }))
      .status,
  ).toBe(200);
  expect(await getDailyTraffic("2026-12-20")).toMatchObject({
    estimatedOccupancy: 4,
    missedWalkIns: 0,
  });
});
