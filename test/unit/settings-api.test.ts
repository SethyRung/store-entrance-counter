import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createApp, createError, createRouter, toWebHandler } from "h3";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CctvCamera } from "#server/utils/cctv-camera";
import { CctvWorker, type CountingSession } from "#server/utils/cctv-worker";
import type { EntranceWindowCounter } from "#server/utils/count-entrance-window";
import type { CameraRuntimeEntry } from "#server/utils/monitor";
import { ApiResponseCode } from "#shared/types/response";
import {
  CAMERA_ID_PATTERN,
  DEFAULT_COUNTING_CONFIG,
  normalizeCameraMetadata,
} from "#shared/utils/settings";
import { DEFAULT_TABLE_DIARY_CONFIG } from "#shared/utils/tables";

const client = new PGlite();
const db = drizzle({ client });
const requireUserSession = vi.fn(async () => ({ user: { id: "u1", role: "admin" } }));
const reloaderSpy = vi.fn();

let appSecret = "s".repeat(32);

vi.mock("hub:db", () => ({ db }));

let handle: ReturnType<typeof toWebHandler>;
let registerSettingsReloader: typeof import("#server/utils/app-settings").registerSettingsReloader;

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
  await applyMigration("0003_fair_vulture.sql");

  ({ registerSettingsReloader } = await import("#server/utils/app-settings"));
  registerSettingsReloader(reloaderSpy);
  const { default: getSettings } = await import("#server/api/settings/index.get");
  const { default: putSettings } = await import("#server/api/settings/index.put");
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
        hasGeminiApiKey: false,
        hasGlobalRtsp: false,
        counting: DEFAULT_COUNTING_CONFIG,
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

    const blockedPut = await putRequest({ version: 0, cameras: [] });
    expect(blockedPut.status).toBe(503);
  });

  it("saves global defaults with a batch and reuses a camera's channel after a custom override", async () => {
    const globalRtsp = {
      address: "192.168.20.45",
      port: 8554,
      username: "recorder-user",
      password: "recorder-password@",
      stream: "02",
    };
    const cameras = Array.from({ length: 16 }, (_, index) => ({
      label: `Camera ${index + 1}`,
      useGlobalChannel: index + 1,
    }));
    expect((await putRequest({ version: 0, cameras })).status).toBe(400);
    expect(reloaderSpy).not.toHaveBeenCalled();

    const created = await putRequest({ version: 0, cameras, globalRtsp });
    expect(created.status).toBe(200);
    const createdText = await created.text();
    expect(createdText).not.toContain(globalRtsp.password);
    expect(createdText).not.toContain(globalRtsp.address);
    const { data } = JSON.parse(createdText);
    expect(data.hasGlobalRtsp).toBe(true);
    expect(data.cameras.map((camera: { globalChannel: number }) => camera.globalChannel)).toEqual(
      cameras.map((camera) => camera.useGlobalChannel),
    );
    const id = data.cameras[15].id as string;
    const firstId = data.cameras[0].id as string;
    const originalUrl =
      "rtsp://recorder-user:recorder-password%40@192.168.20.45:8554/Streaming/Channels/1602";
    expect(reloaderSpy.mock.lastCall?.[0].cameras[id]).toBe(originalUrl);
    const { rows } = await client.query(`SELECT value, secrets FROM app_settings WHERE id = 1`);
    expect(JSON.stringify(rows)).not.toContain(globalRtsp.password);
    expect(JSON.stringify(rows)).not.toContain(globalRtsp.address);
    expect(await (await getRequest()).json()).toMatchObject({ data: { hasGlobalRtsp: true } });

    const override = { id, label: "Entrance", doorNotes: "Front glass door" };
    const firstCamera = { id: firstId, label: "Camera 1" };
    const updated = await putRequest({
      version: 1,
      globalRtsp: { ...globalRtsp, address: "192.168.20.46", stream: "01" },
      cameras: [firstCamera, { ...override, rtspUrl: "rtsp://camera.test/custom" }],
    });
    expect(updated.status).toBe(200);
    expect(reloaderSpy.mock.lastCall?.[0].cameras).toEqual({
      [firstId]:
        "rtsp://recorder-user:recorder-password%40@192.168.20.45:8554/Streaming/Channels/102",
      [id]: "rtsp://camera.test/custom",
    });
    const [{ globalChannel }] = (await updated.json()).data.cameras.slice(1);
    expect(globalChannel).toBe(16);

    const reset = await putRequest({
      version: 2,
      cameras: [firstCamera, { ...override, useGlobalChannel: globalChannel }],
    });
    expect(reset.status).toBe(200);
    expect(reloaderSpy.mock.lastCall?.[0].cameras[id]).toBe(
      "rtsp://recorder-user:recorder-password%40@192.168.20.46:8554/Streaming/Channels/1601",
    );
    expect((await reset.json()).data.cameras[1]).toMatchObject({ ...override, globalChannel: 16 });
  });

  it("generates IDs for new cameras, saves doorway metadata & counting config, and preserves secrets", async () => {
    const rtspEntrance = "rtsp://operator:secret@camera.test:554/201";
    const rtspCheckout = "rtsps://operator:pass2@camera.test:322/202";
    const geminiKey = "secret-gemini-api-key";
    const doorGeometry = {
      box: { x: 0.25, y: 0.2, width: 0.35, height: 0.6 },
      arrow: { fromX: 0.4, fromY: 0.7, toX: 0.4, toY: 0.35 },
    };
    const referenceImage = "data:image/jpeg;base64,/9j/2Q==";
    const counting = {
      storeTimezone: "Asia/Bangkok",
      storeCapacity: 25,
      clipDurationSec: 30,
      clipOverlapSec: 2,
      clipFps: 4,
      videoResolution: "medium" as const,
      videoProcessing: "agentic" as const,
      minEntryConfidence: 0.75,
    };

    const createRes = await putRequest({
      version: 0,
      geminiApiKey: geminiKey,
      counting,
      cameras: [
        {
          label: "Main Entrance",
          rtspUrl: rtspEntrance,
          viewSide: "outside",
          doorNotes: "Double glass doors",
          doorGeometry,
          referenceImage,
        },
      ],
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
      hasGeminiApiKey: true,
      counting,
      cameras: [
        {
          id: entranceId,
          label: "Main Entrance",
          hasUrl: true,
          viewSide: "outside",
          doorNotes: "Double glass doors",
          doorGeometry,
          hasReferenceImage: true,
          referenceImage,
        },
      ],
      version: 1,
      encryptionReady: true,
      updatedBy: "u1",
    });

    expect(reloaderSpy).toHaveBeenCalledTimes(1);
    expect(reloaderSpy).toHaveBeenCalledWith({
      cameras: { [entranceId]: rtspEntrance },
      cameraIds: [entranceId],
      cameraLabels: { [entranceId]: "Main Entrance" },
      cameraMetadata: {
        [entranceId]: {
          viewSide: "outside",
          doorNotes: "Double glass doors",
          doorGeometry,
          referenceImage,
          tableZones: [],
          tableReferenceImage: null,
          counterArea: null,
          counterReferenceImage: null,
        },
      },
      counting,
      tableDiary: DEFAULT_TABLE_DIARY_CONFIG,
      geminiApiKey: geminiKey,
    });

    const dbRows = await client.query<{ value: unknown; secrets: Record<string, string> }>(
      `SELECT value, secrets FROM app_settings WHERE id = 1`,
    );
    expect(JSON.stringify(dbRows.rows[0]?.secrets)).not.toContain(rtspEntrance);
    expect(JSON.stringify(dbRows.rows[0]?.secrets)).not.toContain(geminiKey);

    const updateRes = await putRequest({
      version: 1,
      counting,
      cameras: [
        {
          id: entranceId,
          label: "Front Door",
          viewSide: "outside",
          doorNotes: "Double glass doors",
        },
        {
          label: "Inside Lobby",
          rtspUrl: rtspCheckout,
          viewSide: "inside",
          doorNotes: "Interior foyer",
        },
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
        {
          id: entranceId,
          label: "Front Door",
          hasUrl: true,
          doorGeometry,
          hasReferenceImage: true,
          referenceImage,
        },
        {
          id: checkoutId,
          label: "Inside Lobby",
          hasUrl: true,
          viewSide: "inside",
          doorNotes: "Interior foyer",
          doorGeometry: null,
          hasReferenceImage: false,
          referenceImage: null,
        },
      ],
    });

    const clearRes = await putRequest({
      version: 2,
      clearGeminiApiKey: true,
      counting: DEFAULT_COUNTING_CONFIG,
      cameras: [
        {
          id: entranceId,
          label: "Front Door",
          clearReferenceImage: true,
        },
      ],
    });
    expect(clearRes.status).toBe(200);
    expect((await clearRes.json()).data).toMatchObject({
      hasGeminiApiKey: false,
      counting: DEFAULT_COUNTING_CONFIG,
      cameras: [
        {
          id: entranceId,
          label: "Front Door",
          hasUrl: true,
          doorGeometry: null,
          hasReferenceImage: false,
          referenceImage: null,
        },
      ],
      version: 3,
    });
  });

  it("supports legacy rows with geminiMode and missing metadata/labels while preserving order", async () => {
    const firstSave = await putRequest({
      version: 0,
      cameras: [
        { id: "Cam-02", label: "Cam-02", rtspUrl: "rtsp://camera.test/2" },
        { id: "Cam-01", label: "Cam-01", rtspUrl: "rtsp://camera.test/1" },
        { id: "201", label: "201", rtspUrl: "rtsp://camera.test/201" },
      ],
    });
    expect(firstSave.status).toBe(200);

    // Simulate a legacy pre-video settings row containing geminiMode and no metadata/counting.
    await client.exec(`
      UPDATE app_settings
      SET value = jsonb_build_object('cameraIds', value->'cameraIds', 'geminiMode', 'mock')
      WHERE id = 1
    `);

    const legacyGet = await getRequest();
    expect(legacyGet.status).toBe(200);
    expect((await legacyGet.json()).data).toMatchObject({
      counting: DEFAULT_COUNTING_CONFIG,
      tableDiary: DEFAULT_TABLE_DIARY_CONFIG,
      cameras: [
        {
          id: "Cam-02",
          label: "Cam-02",
          hasUrl: true,
          viewSide: "outside",
        },
        {
          id: "Cam-01",
          label: "Cam-01",
          hasUrl: true,
          viewSide: "outside",
        },
        { id: "201", label: "201", hasUrl: true, viewSide: "outside" },
      ],
    });

    const reordered = await putRequest({
      version: 1,
      cameras: [
        { id: "Cam-01", label: "North Entrance" },
        { id: "Cam-02", label: "South Entrance" },
        { id: "201", label: "Stream 201" },
      ],
    });
    expect(reordered.status).toBe(200);
    expect(
      (await reordered.json()).data.cameras.map((c: { id: string; label: string }) => [
        c.id,
        c.label,
      ]),
    ).toEqual([
      ["Cam-01", "North Entrance"],
      ["Cam-02", "South Entrance"],
      ["201", "Stream 201"],
    ]);
  });

  it("keeps a camera that an older version switched off from counting", async () => {
    const doorGeometry = {
      box: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
      arrow: { fromX: 0.3, fromY: 0.7, toX: 0.3, toY: 0.4 },
    };
    const referenceImage = "data:image/jpeg;base64,/9j/2Q==";
    const camera = { rtspUrl: "rtsp://camera.test/1", doorGeometry, referenceImage };
    await putRequest({
      version: 0,
      cameras: [
        { ...camera, id: "on", label: "On" },
        { ...camera, id: "off", label: "Off" },
      ],
    });
    await client.exec(`
      UPDATE app_settings SET value = jsonb_set(
        jsonb_set(value, '{cameraMetadata,off,enabledForCounting}', 'false'),
        '{cameraMetadata,on,enabledForCounting}', 'true'
      ) WHERE id = 1
    `);
    const { cameras } = (await (await getRequest()).json()).data;
    expect(cameras).toMatchObject([{ doorGeometry }, { doorGeometry: null, referenceImage: null }]);
  });

  it("moves the counter to another camera and keeps it when omitted", async () => {
    const counterArea = { box: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } };
    const counterReferenceImage = "data:image/jpeg;base64,/9j/2Q==";
    const old = { id: "old", label: "Old" };
    const next = { id: "next", label: "Next" };
    await putRequest({
      version: 0,
      cameras: [
        { ...old, rtspUrl: "rtsp://camera.test/1", counterArea, counterReferenceImage },
        { ...next, rtspUrl: "rtsp://camera.test/2" },
      ],
    });
    const kept = await putRequest({ version: 1, cameras: [old, next] });
    expect((await kept.json()).data.cameras).toMatchObject([
      { counterArea, counterReferenceImage },
      { counterArea: null },
    ]);
    const moved = await putRequest({
      version: 2,
      cameras: [
        { ...old, counterArea: null },
        { ...next, counterArea, counterReferenceImage },
      ],
    });
    expect((await moved.json()).data.cameras).toMatchObject([
      { counterArea: null, counterReferenceImage: null },
      { counterArea, counterReferenceImage },
    ]);
  });

  it("keeps table zones when omitted, clears them explicitly, and allows one queue", async () => {
    const area = { box: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } };
    const table = { id: "zone_1", name: "Table 1", kind: "table", area };
    const queue = { id: "zone_q", name: "Queue", kind: "queue", area };
    const tableReferenceImage = "data:image/jpeg;base64,/9j/2Q==";
    const front = { id: "front", label: "Front" };
    const back = { id: "back", label: "Back" };

    const created = await putRequest({
      version: 0,
      tableDiary: { checkIntervalSec: 60 },
      cameras: [
        {
          ...front,
          rtspUrl: "rtsp://camera.test/1",
          tableZones: [table, queue],
          tableReferenceImage,
        },
        { ...back, rtspUrl: "rtsp://camera.test/2" },
      ],
    });
    expect(created.status).toBe(200);

    const kept = await putRequest({ version: 1, cameras: [front, back] });
    expect((await kept.json()).data).toMatchObject({
      tableDiary: { checkIntervalSec: 60 },
      cameras: [{ tableZones: [table, queue], tableReferenceImage }, { tableZones: [] }],
    });
    expect(reloaderSpy.mock.lastCall?.[0].cameraMetadata.front.tableZones).toEqual([table, queue]);

    // The first queue comes from the saved row, not the request.
    const sameName = { ...table, id: "zone_2", name: " table 1" };
    for (const zone of [{ ...queue, id: "zone_q2", name: "Line" }, table, sameName]) {
      const conflict = await putRequest({
        version: 2,
        cameras: [front, { ...back, tableZones: [zone] }],
      });
      expect(conflict.status).toBe(400);
    }

    const cleared = await putRequest({
      version: 2,
      cameras: [{ ...front, tableZones: [] }, back],
    });
    expect((await cleared.json()).data.cameras[0]).toMatchObject({
      tableZones: [],
      tableReferenceImage: null,
    });
  });

  it("rejects stale version conflicts, malformed payloads, and non-admin callers", async () => {
    const first = await putRequest({
      version: 0,
      cameras: [{ id: "entrance", label: "Entrance", rtspUrl: "rtsp://camera.test/1" }],
    });
    expect(first.status).toBe(200);

    expect(
      (
        await putRequest({
          version: 0,
          cameras: [],
        })
      ).status,
    ).toBe(409);

    expect((await putRequest("plain text", "text/plain")).status).toBe(415);

    expect(
      (
        await putRequest({
          version: 1,
          cameras: [{ id: "entrance", label: "   " }],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          geminiApiKey: "key",
          clearGeminiApiKey: true,
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          counting: { ...DEFAULT_COUNTING_CONFIG, storeTimezone: "Mars/Olympus" },
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          counting: { ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 4 },
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          counting: { ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 61 },
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          counting: { ...DEFAULT_COUNTING_CONFIG, minEntryConfidence: 0.4 },
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          counting: { ...DEFAULT_COUNTING_CONFIG, storeCapacity: 0 },
          cameras: [],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          cameras: [{ id: "entrance", label: "Entrance", rtspUrl: "https://not-rtsp.test/stream" }],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          cameras: [{ id: "entrance", label: "Entrance" }, { label: "Checkout" }],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await putRequest({
          version: 1,
          cameras: [
            { id: "entrance", label: "Entrance 1" },
            { id: "entrance", label: "Entrance 2" },
          ],
        })
      ).status,
    ).toBe(400);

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

  it("stops the active session when all enabled cameras or the counter are removed, and preserves valid sessions", async () => {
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

    const doorGeometry = {
      box: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
      arrow: { fromX: 0.3, fromY: 0.7, toX: 0.3, toY: 0.4 },
    };
    const cameras = new Map<string, CameraRuntimeEntry>([
      [
        "entrance",
        {
          id: "entrance",
          label: "Main Entrance",
          camera: source(),
          metadata: normalizeCameraMetadata({ viewSide: "outside", doorGeometry }),
        },
      ],
    ]);
    let counter: EntranceWindowCounter = {
      countWindow: async () => ({
        hasEntry: true,
        hasEntryConfidence: 0.9,
        entryCount: 2,
        entryCountConfidence: 0.9,
        exitCount: 0,
        exitCountConfidence: 0.9,
        exitOverLimit: false,
        overLimit: false,
        overLimitConfidence: 0.99,
        probabilities: { "2": 0.9 },
      }),
    };

    worker = new CctvWorker({
      cameras,
      countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
      encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "none" }),
      get counter() {
        return counter;
      },
      load: async () => session,
      save,
    });

    await vi.advanceTimersByTimeAsync(0);
    await worker.control("start");
    await vi.advanceTimersByTimeAsync(5200);
    expect(worker.status()).toMatchObject({
      state: "running",
      latestWindow: { status: "scored", entryCount: 2 },
    });

    await worker.reload(() => {
      cameras.set("inside", {
        id: "inside",
        label: "Inside Door",
        camera: source(),
        metadata: normalizeCameraMetadata({ viewSide: "inside", doorGeometry }),
      });
    });
    expect(worker.status()).toMatchObject({
      state: "running",
      cameras: [
        { id: "entrance", label: "Main Entrance", status: "live", calibrated: true },
        { id: "inside", label: "Inside Door", status: "live", calibrated: true },
      ],
    });

    await worker.reload(() => {
      cameras.get("entrance")?.camera.close();
      cameras.delete("entrance");
      cameras.get("inside")?.camera.close();
      cameras.delete("inside");
      counter = { countWindow: undefined };
    });
    expect(worker.status()).toMatchObject({
      state: "stopped",
      latestWindow: null,
      countConfigured: false,
    });
    expect(session).toEqual({ state: "stopped", cameraId: null });
  });
});
