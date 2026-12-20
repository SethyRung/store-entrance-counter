import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createApp, createError, createRouter, toWebHandler } from "h3";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CctvCamera } from "../../server/utils/cctv-camera";
import { CctvWorker, type CountingSession } from "../../server/utils/cctv-worker";
import { ApiResponseCode } from "../../shared/types/response";
import { CAMERA_ID_PATTERN } from "../../shared/utils/settings";

const client = new PGlite();
const db = drizzle({ client });
const requireUserSession = vi.fn(async () => ({ user: { id: "u1", role: "admin" } }));
const reloaderSpy = vi.fn();

let appSecret = "s".repeat(32);

vi.mock("hub:db", () => ({ db }));

let handle: ReturnType<typeof toWebHandler>;
let registerSettingsReloader: typeof import("../../server/utils/app-settings").registerSettingsReloader;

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
  vi.stubGlobal("useRuntimeConfig", () => ({ appSecret }));
  await applyMigration("0000_better-auth.sql");
  await applyMigration("0001_brainy_steve_rogers.sql");
  await client.exec(
    `INSERT INTO "user" (id, name, email, role) VALUES ('u1', 'Operator', 'operator@example.com', 'admin')`,
  );
  await applyMigration("0002_glossy_toro.sql");

  ({ registerSettingsReloader } = await import("../../server/utils/app-settings"));
  registerSettingsReloader(reloaderSpy);
  const { default: getSettings } = await import("../../server/api/settings/index.get");
  const { default: putSettings } = await import("../../server/api/settings/index.put");
  const router = createRouter().get("/api/settings", getSettings).put("/api/settings", putSettings);
  handle = toWebHandler(createApp().use(router));
});

beforeEach(async () => {
  appSecret = "s".repeat(32);
  requireUserSession.mockReset();
  requireUserSession.mockResolvedValue({ user: { id: "u1", role: "admin" } });
  reloaderSpy.mockReset();
  await client.exec(`DELETE FROM app_settings`);
});

afterAll(async () => {
  registerSettingsReloader(undefined);
  vi.unstubAllGlobals();
  await client.close();
});

function getRequest() {
  return handle(new Request("http://localhost/api/settings"));
}

function putRequest(body: unknown, contentType = "application/json") {
  return handle(
    new Request("http://localhost/api/settings", {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("settings API", () => {
  it("returns default masked state and flags missing NUXT_APP_SECRET", async () => {
    const initialRes = await getRequest();
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toMatchObject({
      status: { code: ApiResponseCode.Success },
      data: {
        geminiMode: "mock",
        hasGeminiApiKey: false,
        cameras: [],
        version: 0,
        encryptionReady: true,
        updatedAt: null,
        updatedBy: null,
      },
    });

    appSecret = "short";
    const blockedGet = await getRequest();
    expect(blockedGet.status).toBe(200);
    expect((await blockedGet.json()).data.encryptionReady).toBe(false);

    const blockedPut = await putRequest({ version: 0, geminiMode: "mock", cameras: [] });
    expect(blockedPut.status).toBe(503);
  });

  it("generates IDs for new cameras, edits labels without re-entering secrets, and triggers reload", async () => {
    const rtspEntrance = "rtsp://operator:secret@camera.test:554/201";
    const rtspCheckout = "rtsps://operator:pass2@camera.test:322/202";
    const geminiKey = "secret-gemini-api-key";

    const createRes = await putRequest({
      version: 0,
      geminiMode: "live",
      geminiApiKey: geminiKey,
      cameras: [{ label: "Main Entrance", rtspUrl: rtspEntrance }],
    });
    expect(createRes.status).toBe(200);
    const createdText = await createRes.text();
    expect(createdText).not.toContain(rtspEntrance);
    expect(createdText).not.toContain(geminiKey);
    const createdData = JSON.parse(createdText).data;
    const entranceId = createdData.cameras[0]?.id as string;
    expect(entranceId).toMatch(/^cam_[0-9a-f]{12}$/);
    expect(entranceId).toMatch(CAMERA_ID_PATTERN);

    expect(createdData).toMatchObject({
      geminiMode: "live",
      hasGeminiApiKey: true,
      cameras: [{ id: entranceId, label: "Main Entrance", hasUrl: true }],
      version: 1,
      encryptionReady: true,
      updatedBy: "u1",
    });

    expect(reloaderSpy).toHaveBeenCalledTimes(1);
    expect(reloaderSpy).toHaveBeenCalledWith({
      cameras: { [entranceId]: rtspEntrance },
      cameraIds: [entranceId],
      cameraLabels: { [entranceId]: "Main Entrance" },
      geminiMode: "live",
      geminiApiKey: geminiKey,
    });

    const dbRows = await client.query<{ value: unknown; secrets: Record<string, string> }>(
      `SELECT value, secrets FROM app_settings WHERE id = 1`,
    );
    expect(dbRows.rows[0]?.value).toEqual({
      cameraIds: [entranceId],
      cameraLabels: { [entranceId]: "Main Entrance" },
      geminiMode: "live",
    });
    expect(JSON.stringify(dbRows.rows[0]?.secrets)).not.toContain(rtspEntrance);
    expect(JSON.stringify(dbRows.rows[0]?.secrets)).not.toContain(geminiKey);

    // Rename label & add second camera with auto-generated ID while keeping existing secrets.
    const updateRes = await putRequest({
      version: 1,
      geminiMode: "live",
      cameras: [
        { id: entranceId, label: "Front Door" },
        { label: "Checkout Counter", rtspUrl: rtspCheckout },
      ],
    });
    expect(updateRes.status).toBe(200);
    const updatedData = (await updateRes.json()).data;
    const checkoutId = updatedData.cameras[1]?.id as string;
    expect(checkoutId).toMatch(/^cam_[0-9a-f]{12}$/);
    expect(checkoutId).not.toBe(entranceId);
    expect(updatedData).toMatchObject({
      version: 2,
      hasGeminiApiKey: true,
      cameras: [
        { id: entranceId, label: "Front Door", hasUrl: true },
        { id: checkoutId, label: "Checkout Counter", hasUrl: true },
      ],
    });
    expect(reloaderSpy).toHaveBeenLastCalledWith({
      cameras: { [entranceId]: rtspEntrance, [checkoutId]: rtspCheckout },
      cameraIds: [entranceId, checkoutId],
      cameraLabels: { [entranceId]: "Front Door", [checkoutId]: "Checkout Counter" },
      geminiMode: "live",
      geminiApiKey: geminiKey,
    });

    // Clear Gemini key in mock mode and drop first camera.
    const clearRes = await putRequest({
      version: 2,
      geminiMode: "mock",
      clearGeminiApiKey: true,
      cameras: [{ id: checkoutId, label: "Checkout Counter" }],
    });
    expect(clearRes.status).toBe(200);
    expect((await clearRes.json()).data).toMatchObject({
      geminiMode: "mock",
      hasGeminiApiKey: false,
      cameras: [{ id: checkoutId, label: "Checkout Counter", hasUrl: true }],
      version: 3,
    });
    expect(reloaderSpy).toHaveBeenLastCalledWith({
      cameras: { [checkoutId]: rtspCheckout },
      cameraIds: [checkoutId],
      cameraLabels: { [checkoutId]: "Checkout Counter" },
      geminiMode: "mock",
      geminiApiKey: undefined,
    });
  });

  it("supports legacy rows without cameraLabels and preserves custom camera order", async () => {
    const firstSave = await putRequest({
      version: 0,
      geminiMode: "mock",
      cameras: [
        { id: "Cam-02", label: "Cam-02", rtspUrl: "rtsp://camera.test/2" },
        { id: "Cam-01", label: "Cam-01", rtspUrl: "rtsp://camera.test/1" },
        { id: "201", label: "201", rtspUrl: "rtsp://camera.test/201" },
        { id: "101", label: "101", rtspUrl: "rtsp://camera.test/101" },
      ],
    });
    expect(firstSave.status).toBe(200);

    // Strip cameraLabels directly in PostgreSQL to simulate a pre-label legacy record.
    await client.exec(`
      UPDATE app_settings
      SET value = jsonb_build_object('cameraIds', value->'cameraIds', 'geminiMode', value->'geminiMode')
      WHERE id = 1
    `);

    const legacyGet = await getRequest();
    expect((await legacyGet.json()).data.cameras).toEqual([
      { id: "Cam-02", label: "Cam-02", hasUrl: true },
      { id: "Cam-01", label: "Cam-01", hasUrl: true },
      { id: "201", label: "201", hasUrl: true },
      { id: "101", label: "101", hasUrl: true },
    ]);

    const reordered = await putRequest({
      version: 1,
      geminiMode: "mock",
      cameras: [
        { id: "Cam-01", label: "North Entrance" },
        { id: "Cam-02", label: "South Entrance" },
        { id: "201", label: "Stream 201" },
        { id: "101", label: "Stream 101" },
      ],
    });
    expect(reordered.status).toBe(200);
    expect((await reordered.json()).data.cameras).toEqual([
      { id: "Cam-01", label: "North Entrance", hasUrl: true },
      { id: "Cam-02", label: "South Entrance", hasUrl: true },
      { id: "201", label: "Stream 201", hasUrl: true },
      { id: "101", label: "Stream 101", hasUrl: true },
    ]);
    expect(reloaderSpy).toHaveBeenLastCalledWith({
      cameras: {
        "Cam-01": "rtsp://camera.test/1",
        "Cam-02": "rtsp://camera.test/2",
        "201": "rtsp://camera.test/201",
        "101": "rtsp://camera.test/101",
      },
      cameraIds: ["Cam-01", "Cam-02", "201", "101"],
      cameraLabels: {
        "Cam-01": "North Entrance",
        "Cam-02": "South Entrance",
        "201": "Stream 201",
        "101": "Stream 101",
      },
      geminiMode: "mock",
      geminiApiKey: undefined,
    });
  });

  it("rejects stale version conflicts, malformed payloads, and non-admin callers", async () => {
    const first = await putRequest({
      version: 0,
      geminiMode: "mock",
      cameras: [{ id: "entrance", label: "Entrance", rtspUrl: "rtsp://camera.test/1" }],
    });
    expect(first.status).toBe(200);

    const conflict = await putRequest({
      version: 0,
      geminiMode: "mock",
      cameras: [],
    });
    expect(conflict.status).toBe(409);

    expect((await putRequest("plain text", "text/plain")).status).toBe(415);

    const blankLabel = await putRequest({
      version: 1,
      geminiMode: "mock",
      cameras: [{ id: "entrance", label: "   " }],
    });
    expect(blankLabel.status).toBe(400);

    const noKeyLive = await putRequest({
      version: 1,
      geminiMode: "live",
      cameras: [{ id: "entrance", label: "Entrance" }],
    });
    expect(noKeyLive.status).toBe(400);

    const bothKeyAndClear = await putRequest({
      version: 1,
      geminiMode: "mock",
      geminiApiKey: "key",
      clearGeminiApiKey: true,
      cameras: [],
    });
    expect(bothKeyAndClear.status).toBe(400);

    const invalidUrl = await putRequest({
      version: 1,
      geminiMode: "mock",
      cameras: [{ id: "entrance", label: "Entrance", rtspUrl: "https://not-rtsp.test/stream" }],
    });
    expect(invalidUrl.status).toBe(400);

    const missingNewUrl = await putRequest({
      version: 1,
      geminiMode: "mock",
      cameras: [{ id: "entrance", label: "Entrance" }, { label: "Checkout" }],
    });
    expect(missingNewUrl.status).toBe(400);

    const duplicateIds = await putRequest({
      version: 1,
      geminiMode: "mock",
      cameras: [
        { id: "entrance", label: "Entrance 1" },
        { id: "entrance", label: "Entrance 2" },
      ],
    });
    expect(duplicateIds.status).toBe(400);

    requireUserSession.mockRejectedValueOnce(
      createError({ statusCode: 403, statusMessage: "Forbidden" }),
    );
    expect((await getRequest()).status).toBe(403);
  });
});

describe("CctvWorker.reload", () => {
  let worker: CctvWorker | undefined;

  afterEach(() => {
    worker?.close();
    worker = undefined;
    vi.useRealTimers();
  });

  it("stops the active session when its camera or counter is removed, and preserves valid sessions", async () => {
    vi.useFakeTimers();
    let session: CountingSession = { state: "stopped", cameraId: null };
    const save = vi.fn(async (next: CountingSession) => {
      session = next;
    });
    const source = () =>
      new CctvCamera(async function* (signal) {
        yield Buffer.from("frame");
        if (!signal.aborted) await once(signal, "abort");
      });

    const cameras = new Map<string, CctvCamera>([["entrance", source()]]);
    const cameraLabels = new Map<string, string>([["entrance", "Main Entrance"]]);
    let counter: { mode: "mock" | "live"; count?: () => Promise<any> } = {
      mode: "mock",
      count: async () => ({
        count: 5,
        overLimit: false,
        rangeConfidence: 0.9,
        countConfidence: 0.9,
        overLimitConfidence: 0.9,
      }),
    };

    worker = new CctvWorker({
      cameras,
      cameraLabels,
      get counter() {
        return counter;
      },
      load: async () => session,
      save,
    });

    await vi.advanceTimersByTimeAsync(0);
    await worker.control("start", "entrance");
    await vi.advanceTimersByTimeAsync(500);
    expect(worker.status()).toMatchObject({
      state: "running",
      cameraId: "entrance",
      latest: { count: 5 },
    });

    // Adding a second camera without removing entrance keeps the session running.
    await worker.reload(() => {
      cameras.set("checkout", source());
      cameraLabels.set("checkout", "Checkout");
    });
    expect(worker.status()).toMatchObject({
      state: "running",
      cameraId: "entrance",
      cameras: [
        { id: "entrance", label: "Main Entrance", status: "live" },
        { id: "checkout", label: "Checkout", status: "idle" },
      ],
    });

    // Removing the active camera stops the running session and clears latest count.
    await worker.reload(() => {
      cameras.get("entrance")?.close();
      cameras.delete("entrance");
      cameraLabels.delete("entrance");
      counter = { mode: "live", count: undefined };
    });
    expect(worker.status()).toMatchObject({
      state: "stopped",
      cameraId: null,
      latest: null,
      countConfigured: false,
    });
    expect(session).toEqual({ state: "stopped", cameraId: null });
  });
});
