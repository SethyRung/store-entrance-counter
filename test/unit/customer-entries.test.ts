import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createApp, createError, createRouter, toWebHandler } from "h3";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { countingWindows } from "#server/db/schema";
import { formatStoreDate } from "#server/utils/customer-entry-date";
import { ApiResponseCode } from "#shared/types/response";
import { isAdminUser } from "#shared/utils/auth";

const client = new PGlite();
const db = drizzle({ client });
const requireUserSession = vi.fn(async () => {});
vi.mock("hub:db", () => ({ db }));

let handle: ReturnType<typeof toWebHandler>;
let completeCountingWindow: typeof import("#server/utils/counting-windows").completeCountingWindow;
let getDailyCustomerEntryCount: typeof import("#server/utils/customer-entries").getDailyCustomerEntryCount;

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
  await client.exec(
    `INSERT INTO "user" (id, name, email, role) VALUES ('u1', 'Operator', 'operator@example.com', 'admin')`,
  );
  await applyMigration("0002_glossy_toro.sql");
  await applyMigration("0003_fair_vulture.sql");
  await applyMigration("0004_window_correction.sql");
  await applyMigration("0005_walk_out_counts.sql");
  const { default: list } = await import("#server/api/customer-entries/index.get");
  const { default: put } = await import("#server/api/customer-entries/[date].put");
  ({ getDailyCustomerEntryCount } = await import("#server/utils/customer-entries"));
  ({ completeCountingWindow } = await import("#server/utils/counting-windows"));
  const router = createRouter()
    .get("/api/customer-entries", list)
    .put("/api/customer-entries/:date", put);
  handle = toWebHandler(createApp().use(router));
});

beforeEach(async () => {
  requireUserSession.mockClear();
  await client.exec(`DELETE FROM daily_customer_counts`);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await client.close();
});

function request(path = "", options?: RequestInit) {
  return handle(new Request(`http://localhost/api/customer-entries${path}`, options));
}

function save(
  date: string,
  entries: number,
  options?: { expectedUpdatedAt?: string | null; extra?: Record<string, unknown> },
) {
  return request(`/${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entries,
      ...(options?.expectedUpdatedAt !== undefined
        ? { expectedUpdatedAt: options.expectedUpdatedAt }
        : {}),
      ...options?.extra,
    }),
  });
}

it("preserves existing user data when applying the daily_customer_counts migration", async () => {
  const result = await client.query<{ id: string; email: string; role: string }>(
    `SELECT id, email, role FROM "user" WHERE id = 'u1'`,
  );
  expect(result.rows).toEqual([{ id: "u1", email: "operator@example.com", role: "admin" }]);
});

it("preserves updatedAt on identical retries, updates on changes, and supports zero", async () => {
  const firstRes = await save("2026-12-10", 7);
  expect(firstRes.status).toBe(200);
  const first = (await firstRes.json()).data;

  await new Promise((resolve) => setTimeout(resolve, 15));
  const retryRes = await save("2026-12-10", 7);
  expect(retryRes.status).toBe(200);
  const retry = (await retryRes.json()).data;
  expect(retry.updatedAt).toBe(first.updatedAt);

  await new Promise((resolve) => setTimeout(resolve, 15));
  const updatedRes = await save("2026-12-10", 8);
  expect(updatedRes.status).toBe(200);
  const updated = (await updatedRes.json()).data;
  expect(updated.entries).toBe(8);
  expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));

  expect((await save("2026-12-13", 0)).status).toBe(200);
  const listRes = await request("?from=2026-12-10&to=2026-12-13");
  expect(listRes.status).toBe(200);
  expect(await listRes.json()).toMatchObject({
    status: { code: "SUCCESS" },
    data: [
      { date: "2026-12-10", entries: 8 },
      { date: "2026-12-13", entries: 0 },
    ],
  });
});

it("handles concurrent PUTs for the same date without conflict errors", async () => {
  const [resA, resB] = await Promise.all([save("2026-12-14", 10), save("2026-12-14", 11)]);
  expect(resA.status).toBe(200);
  expect(resB.status).toBe(200);

  const listRes = await request("?from=2026-12-14&to=2026-12-14");
  const { data } = await listRes.json();
  expect(data).toHaveLength(1);
  expect([10, 11]).toContain(data[0].entries);
});

it("enforces optional optimistic concurrency via expectedUpdatedAt", async () => {
  const createRes = await save("2026-12-15", 4, { expectedUpdatedAt: null });
  expect(createRes.status).toBe(200);
  const created = (await createRes.json()).data;

  const duplicateCreate = await save("2026-12-15", 5, { expectedUpdatedAt: null });
  expect(duplicateCreate.status).toBe(409);

  await new Promise((resolve) => setTimeout(resolve, 15));
  const updateRes = await save("2026-12-15", 6, { expectedUpdatedAt: created.updatedAt });
  expect(updateRes.status).toBe(200);
  const updated = (await updateRes.json()).data;
  expect(updated.entries).toBe(6);

  await new Promise((resolve) => setTimeout(resolve, 15));
  const unchangedRes = await save("2026-12-15", 6, { expectedUpdatedAt: updated.updatedAt });
  expect(unchangedRes.status).toBe(200);
  expect((await unchangedRes.json()).data.updatedAt).toBe(updated.updatedAt);

  const staleRes = await save("2026-12-15", 9, { expectedUpdatedAt: created.updatedAt });
  expect(staleRes.status).toBe(409);

  const listRes = await request("?from=2026-12-15&to=2026-12-15");
  expect((await listRes.json()).data).toMatchObject([{ date: "2026-12-15", entries: 6 }]);
});

it("filters inclusive ranges for from-only, to-only, both, and unfiltered queries", async () => {
  await save("2026-12-12", 9);
  await save("2026-12-09", 6);
  await save("2026-12-10", 8);
  await save("2026-12-13", 0);

  const allRes = await request();
  expect(allRes.status).toBe(200);
  expect((await allRes.json()).data.map((row: { date: string }) => row.date)).toEqual([
    "2026-12-09",
    "2026-12-10",
    "2026-12-12",
    "2026-12-13",
  ]);

  const fromOnly = await request("?from=2026-12-10");
  expect((await fromOnly.json()).data.map((row: { date: string }) => row.date)).toEqual([
    "2026-12-10",
    "2026-12-12",
    "2026-12-13",
  ]);

  const toOnly = await request("?to=2026-12-10");
  expect((await toOnly.json()).data.map((row: { date: string }) => row.date)).toEqual([
    "2026-12-09",
    "2026-12-10",
  ]);

  const bounded = await request("?from=2026-12-10&to=2026-12-12");
  expect((await bounded.json()).data.map((row: { date: string }) => row.date)).toEqual([
    "2026-12-10",
    "2026-12-12",
  ]);
});

it("rejects non-JSON payloads, invalid dates, out-of-range totals, extra fields, and reversed ranges", async () => {
  const nonJson = await request("/2026-12-10", {
    method: "PUT",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ entries: 1 }),
  });
  expect(nonJson.status).toBe(415);

  expect((await save("0000-01-01", 1)).status).toBe(400);
  expect((await save("2026-02-29", 2)).status).toBe(400);
  expect((await save("2026-12-10", -1)).status).toBe(400);
  expect((await save("2026-12-10", 0.5)).status).toBe(400);
  expect((await save("2026-12-10", 2_147_483_648)).status).toBe(400);
  expect((await save("2026-12-10", 1, { extra: { unexpected: true } })).status).toBe(400);
  expect((await request("?from=2026-12-01&extra=1")).status).toBe(400);

  const reversed = await request("?from=2026-12-13&to=2026-12-12");
  expect(reversed.status).toBe(400);
  expect(await reversed.json()).toMatchObject({
    status: {
      code: "VALIDATION_ERROR",
      message: "The start date must be on or before the end date.",
    },
    data: null,
  });
});

it("requires administrator access and supports multi-role and ban checks", async () => {
  requireUserSession.mockRejectedValueOnce(createError({ statusCode: 401 }));
  expect((await request()).status).toBe(401);

  requireUserSession.mockRejectedValueOnce(createError({ statusCode: 403 }));
  expect((await save("2026-12-15", 5)).status).toBe(403);
  expect(requireUserSession).toHaveBeenLastCalledWith(expect.anything(), {
    rule: expect.any(Function),
  });

  expect(isAdminUser({ role: "admin" })).toBe(true);
  expect(isAdminUser({ role: "user,admin" })).toBe(true);
  expect(isAdminUser({ role: "user" })).toBe(false);
  expect(isAdminUser({ role: null })).toBe(false);
  expect(isAdminUser({ role: "admin", banned: true, banExpires: null })).toBe(false);
  expect(
    isAdminUser({ role: "admin", banned: true, banExpires: new Date(Date.now() + 60_000) }),
  ).toBe(false);
  expect(
    isAdminUser({ role: "admin", banned: true, banExpires: new Date(Date.now() - 60_000) }),
  ).toBe(true);
});

it("atomically increments daily totals and coexists with manual PUT overrides", async () => {
  const storeDate = "2026-12-20";
  const windowStart = new Date(`${storeDate}T10:00:00Z`);
  const windowEnd = new Date(`${storeDate}T10:00:30Z`);
  await db.insert(countingWindows).values(
    ["first", "second", "third"].map((id) => ({
      id,
      storeDate,
      windowStart,
      windowEnd,
      overlapSec: 0,
      cameraIds: [],
      status: "scoring" as const,
    })),
  );
  const completedAt = windowEnd.toISOString();
  await completeCountingWindow("first", { entryCount: 3, completedAt });
  await completeCountingWindow("second", { entryCount: 4, completedAt });
  expect(await getDailyCustomerEntryCount("2026-12-20")).toBe(7);

  const overrideRes = await save("2026-12-20", 12);
  expect(overrideRes.status).toBe(200);
  expect(await getDailyCustomerEntryCount("2026-12-20")).toBe(12);

  await completeCountingWindow("third", { entryCount: 2, completedAt });
  expect(await getDailyCustomerEntryCount("2026-12-20")).toBe(14);
});

it("computes YYYY-MM-DD in the configured store timezone across midnight boundaries", () => {
  const utcEvening = new Date("2026-12-20T20:30:00.000Z");
  expect(formatStoreDate(utcEvening, "UTC")).toBe("2026-12-20");
  // UTC+7 is already 03:30 on Dec 21.
  expect(formatStoreDate(utcEvening, "Asia/Bangkok")).toBe("2026-12-21");
});
