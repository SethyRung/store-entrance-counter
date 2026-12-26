import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { CctvCamera, readCameraFrames } from "#server/utils/cctv-camera";
import { CctvWorker, type CountingSession } from "#server/utils/cctv-worker";
import type {
  EntranceWindowDecisionInput,
  EntranceWindowDecisionResult,
} from "#server/utils/count-entrance-window";
import type { WindowPersistence } from "#server/utils/entrance-monitor";
import type { CameraRuntimeEntry } from "#server/utils/monitor";
import type { CountingWindowRecord } from "#shared/types/counter";
import {
  DEFAULT_COUNTING_CONFIG,
  normalizeCameraMetadata,
  type CameraCountingMetadata,
} from "#shared/utils/settings";

const defaultDecision: EntranceWindowDecisionResult = {
  hasEntry: true,
  hasEntryConfidence: 0.92,
  entryCount: 3,
  entryCountConfidence: 0.88,
  exitCount: 1,
  exitCountConfidence: 0.9,
  exitOverLimit: false,
  overLimit: false,
  overLimitConfidence: 0.99,
  probabilities: { "3": 0.88, "2": 0.12 },
};

const doorGeometry = {
  box: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
  arrow: { fromX: 0.3, fromY: 0.7, toX: 0.3, toY: 0.4 },
};

function makeCameraEntry(
  id: string,
  camera: CctvCamera,
  options?: { label?: string; metadata?: Partial<CameraCountingMetadata> },
): CameraRuntimeEntry {
  return {
    id,
    label: options?.label ?? id,
    camera,
    metadata: normalizeCameraMetadata(options?.metadata ?? { doorGeometry }),
  };
}

function createMemoryPersistence(initialToday = 0) {
  const created: CountingWindowRecord[] = [];
  const updated: Array<{ id: string; patch: Record<string, unknown> }> = [];
  let dailyTotal = initialToday;
  let exits = 0;
  let occupancy = 0;

  const persistence: WindowPersistence = {
    create: vi.fn(async (row) => {
      created.push(row);
    }),
    update: vi.fn(async (id, patch) => {
      updated.push({ id, patch });
    }),
    complete: vi.fn(async (id, patch) => {
      updated.push({ id, patch });
      dailyTotal += patch.entryCount ?? 0;
      exits += patch.exitCount ?? 0;
      occupancy += (patch.entryCount ?? 0) - (patch.exitCount ?? 0);
      return { dailyTotal };
    }),
    getDailyTotal: vi.fn(async () => dailyTotal),
    getDailyTraffic: vi.fn(async () => ({
      exits,
      estimatedOccupancy: Math.max(0, occupancy),
      orders: { orders: 0, people: 0 },
      missedWalkIns: 0,
      noRecentOrders: false,
    })),
  };

  return { persistence, created, updated };
}

let worker: CctvWorker | undefined;
afterEach(() => {
  worker?.close();
  worker = undefined;
  vi.useRealTimers();
});

it("captures synchronized windows, lets in-flight jobs finish on stop, and restores state", async () => {
  vi.useFakeTimers();
  let session: CountingSession = { state: "stopped", cameraId: null };
  const save = vi.fn(async (next: CountingSession) => {
    session = next;
  });
  const load = async () => session;
  const resolvers: Array<(value: EntranceWindowDecisionResult) => void> = [];
  const countWindow = vi.fn(
    (_input: EntranceWindowDecisionInput, _signal?: AbortSignal) =>
      new Promise<EntranceWindowDecisionResult>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  const encodeClip = vi.fn(async () => ({
    videoMp4: Buffer.from("mp4"),
    overlayMode: "none" as const,
  }));
  const connect = vi.fn(async function* (signal: AbortSignal) {
    while (!signal.aborted) {
      yield Buffer.from("frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const { persistence } = createMemoryPersistence(4);
  const options = () => ({
    cameras: new Map([["entrance", makeCameraEntry("entrance", new CctvCamera(connect))]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 1 }),
    counter: { countWindow },
    encodeClip,
    persistWindow: persistence,
    load,
    save,
  });

  worker = new CctvWorker(options());
  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");
  await worker.control("start");
  expect(save).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(5000);
  expect(countWindow).toHaveBeenCalledTimes(1);
  expect(countWindow.mock.calls[0]?.[0].overlapSec).toBe(0);
  expect(worker.status().queue).toEqual({ active: 1, pending: 0 });

  await worker.control("stop");
  expect(countWindow.mock.calls[0]?.[1]?.aborted).toBe(false);
  resolvers[0]?.(defaultDecision);
  await vi.advanceTimersByTimeAsync(0);

  expect(worker.status()).toMatchObject({
    state: "stopped",
    todayEntries: 7,
    todayExits: 1,
    estimatedOccupancy: 2,
    queue: { active: 0, pending: 0 },
    latestWindow: { status: "scored", entryCount: 3, exitCount: 1 },
  });

  await vi.advanceTimersByTimeAsync(6000);
  expect(countWindow).toHaveBeenCalledTimes(1);

  await worker.control("start");
  await vi.advanceTimersByTimeAsync(5000);
  expect(countWindow).toHaveBeenCalledTimes(2);
  expect(countWindow.mock.calls[1]?.[0].overlapSec).toBe(0);
  resolvers[1]?.(defaultDecision);
  await vi.advanceTimersByTimeAsync(5000);
  expect(countWindow).toHaveBeenCalledTimes(3);
  expect(countWindow.mock.calls[2]?.[0].overlapSec).toBe(1);

  worker.close();
  worker = new CctvWorker(options());
  await vi.advanceTimersByTimeAsync(5250);
  expect(worker.status().state).toBe("running");
  expect(countWindow).toHaveBeenCalledTimes(4);

  // Two windows can score at once, so the next one waits and must also survive a stop.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(countWindow).toHaveBeenCalledTimes(5);
  expect(worker.status().queue).toEqual({ active: 2, pending: 1 });
  await worker.control("stop");
  for (let i = 3; i < 6; i++) {
    resolvers[i]?.(defaultDecision);
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(countWindow).toHaveBeenCalledTimes(6);
  expect(worker.status()).toMatchObject({
    state: "stopped",
    queue: { active: 0, pending: 0 },
    latestWindow: { status: "scored" },
  });
});

it("preserves active counting buffers when viewers connect or snapshots are taken", async () => {
  vi.useFakeTimers();
  const camera = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("live-frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const countWindow = vi.fn(async () => defaultDecision);
  const encodeClip = vi.fn(async ({ frames }) => {
    expect(frames.length).toBeGreaterThan(2);
    return { videoMp4: Buffer.from("mp4"), overlayMode: "none" as const };
  });

  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", camera)]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 1 }),
    counter: { countWindow },
    encodeClip,
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });

  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");
  await vi.advanceTimersByTimeAsync(3000);

  const releaseViewer = camera.acquireViewer();
  const snap = await camera.snapshot(new AbortController().signal, 500);
  expect(snap?.toString()).toBe("live-frame");
  releaseViewer();

  await vi.advanceTimersByTimeAsync(2000);
  expect(encodeClip).toHaveBeenCalledTimes(1);
  expect(countWindow).toHaveBeenCalledTimes(1);
});

it("excludes cameras with only stale overlap frames and survives partial encode failure", async () => {
  vi.useFakeTimers();
  const continuousCam = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("outside");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const dyingCam = new CctvCamera(async function* (signal) {
    yield Buffer.from("dying-early");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!signal.aborted) {
      await once(signal, "abort");
    }
  });
  const encodeErrorCam = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("broken-encode");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const disabledCam = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("lobby");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });

  const countWindow = vi.fn(async () => defaultDecision);
  const encodeClip = vi.fn(async ({ frames }) => {
    const source = frames[0]?.data.toString();
    if (source === "broken-encode") {
      throw new Error("Encoder error");
    }
    return { videoMp4: Buffer.from(`mp4:${source}`), overlayMode: "none" as const };
  });
  const { persistence, updated } = createMemoryPersistence();

  worker = new CctvWorker({
    cameras: new Map([
      ["outside", makeCameraEntry("outside", continuousCam, { label: "Outside Cam" })],
      ["dying", makeCameraEntry("dying", dyingCam, { label: "Dying Cam" })],
      ["broken", makeCameraEntry("broken", encodeErrorCam, { label: "Broken Cam" })],
      [
        "lobby",
        makeCameraEntry("lobby", disabledCam, {
          label: "Lobby Preview",
          metadata: { viewSide: "overhead" },
        }),
      ],
    ]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 1 }),
    counter: { countWindow },
    encodeClip,
    persistWindow: persistence,
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });

  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");

  await vi.advanceTimersByTimeAsync(5000);
  await vi.advanceTimersByTimeAsync(0);
  expect(countWindow).toHaveBeenCalledTimes(1);
  expect(countWindow.mock.calls[0]?.[0].clips.map((c) => c.cameraId)).toEqual(["outside", "dying"]);
  expect(updated.at(-1)?.patch.cameraIds).toEqual(["outside", "dying"]);

  // Window 2 (5s..10s): dyingCam only has its t=0 frame (stale overlap), so only outside survives.
  await vi.advanceTimersByTimeAsync(5000);
  await vi.advanceTimersByTimeAsync(0);
  expect(countWindow).toHaveBeenCalledTimes(2);
  expect(countWindow.mock.calls[1]?.[0].clips.map((c) => c.cameraId)).toEqual(["outside"]);
  expect(updated.at(-1)?.patch.cameraIds).toEqual(["outside"]);
});

it("runs async scoring concurrently, guards out-of-order latestWindow, and updates todayEntries on manual edit and midnight rollover", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T23:59:52.000Z"));
  const resolvers: Array<(value: EntranceWindowDecisionResult) => void> = [];
  const countWindow = vi.fn(
    () =>
      new Promise<EntranceWindowDecisionResult>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  const cam = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const { persistence, created } = createMemoryPersistence(5);

  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", cam)]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
    counter: { countWindow },
    encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "none" as const }),
    persistWindow: persistence,
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
    maxConcurrentScoring: 2,
    maxPendingWindows: 1,
  });

  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");
  expect(worker.status().todayEntries).toBe(5);

  worker.notifyDailyEntryUpdated("2026-12-20", 12);
  expect(worker.status().todayEntries).toBe(12);

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().queue).toEqual({ active: 1, pending: 0 });

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().queue).toEqual({ active: 2, pending: 0 });
  expect(countWindow).toHaveBeenCalledTimes(2);
  expect(persistence.getDailyTotal).toHaveBeenCalledWith("2026-12-21");
  expect(persistence.getDailyTraffic).toHaveBeenCalledWith("2026-12-21");

  resolvers[1]?.({ ...defaultDecision, entryCount: 4 });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.status().latestWindow?.entryCount).toBe(4);

  resolvers[0]?.({ ...defaultDecision, entryCount: 1 });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.status().latestWindow?.entryCount).toBe(4);

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().queue).toEqual({ active: 1, pending: 0 });

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().queue).toEqual({ active: 2, pending: 0 });

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().queue).toEqual({ active: 2, pending: 1 });

  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().latestWindow?.status).toBe("dropped");
  expect(created.some((row) => row.status === "dropped")).toBe(true);

  resolvers[2]?.({ ...defaultDecision, entryCount: 2 });
  resolvers[3]?.({ ...defaultDecision, entryCount: 2 });
  await vi.advanceTimersByTimeAsync(0);
  expect(resolvers).toHaveLength(5);
  resolvers[4]?.({ ...defaultDecision, entryCount: 2 });
  await vi.advanceTimersByTimeAsync(0);
  expect(persistence.complete).toHaveBeenCalled();
});

it("reconnects a lost camera while counting is active", async () => {
  vi.useFakeTimers();
  const connect = vi.fn(async function* (signal: AbortSignal) {
    if (connect.mock.calls.length === 1) return;
    yield Buffer.from("frame");
    if (!signal.aborted) await once(signal, "abort");
  });
  const countWindow = vi.fn(async () => defaultDecision);
  const { persistence, created } = createMemoryPersistence();
  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", new CctvCamera(connect))]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
    counter: { countWindow },
    encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "none" as const }),
    persistWindow: persistence,
    load: async () => ({ state: "running", cameraId: null }),
    save: async () => {},
  });

  await vi.advanceTimersByTimeAsync(500);
  expect(worker.status().camera).toBe("retrying");
  await vi.advanceTimersByTimeAsync(2000);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(worker.status().camera).toBe("live");

  await vi.advanceTimersByTimeAsync(3000);
  expect(countWindow).toHaveBeenCalledTimes(1);
  expect(created.at(-1)?.status).toBe("scoring");
});

it("reads multipart frames when pipe chunks split both headers and payloads", async () => {
  const header = "--ffmpeg\r\nContent-type: image/jpeg\r\nContent-length: 4\r\n\r\n";
  const wire = Buffer.from(`${header}jpeg\r\n${header}next\r\n--ffmpeg\r\n`);
  const chunks = (async function* () {
    for (const byte of wire) yield Buffer.from([byte]);
  })();
  const frames: string[] = [];
  for await (const frame of readCameraFrames(chunks)) frames.push(frame.toString());
  expect(frames).toEqual(["jpeg", "next"]);
});

it("wakes an idle camera for snapshots, keeps it warm briefly, and times out cleanly", async () => {
  vi.useFakeTimers();
  let deliverFrames = true;
  const source = new CctvCamera(async function* (signal) {
    if (deliverFrames) yield Buffer.from("snap-jpeg");
    if (!signal.aborted) await once(signal, "abort");
  });

  try {
    const firstController = new AbortController();
    const pendingSnap = source.snapshot(firstController.signal, 1000);
    await vi.advanceTimersByTimeAsync(100);
    expect((await pendingSnap)?.toString()).toBe("snap-jpeg");
    expect(source.status()).toBe("live");

    await vi.advanceTimersByTimeAsync(5000);
    source.tick(false, Date.now());
    expect(source.status()).toBe("live");

    await vi.advanceTimersByTimeAsync(11_000);
    source.tick(false, Date.now());
    await vi.advanceTimersByTimeAsync(0);
    expect(source.status()).toBe("idle");

    deliverFrames = false;
    const timeoutSnap = source.snapshot(new AbortController().signal, 300);
    await vi.advanceTimersByTimeAsync(350);
    expect(await timeoutSnap).toBeNull();

    const abortedController = new AbortController();
    abortedController.abort();
    expect(await source.snapshot(abortedController.signal, 500)).toBeNull();
  } finally {
    source.close();
  }
});

function parseSseChunk(chunk: string) {
  const lines = chunk.trimEnd().split("\n");
  let event = "";
  let data = "";
  for (const line of lines) {
    if (line.startsWith("event: ")) event = line.slice(7);
    if (line.startsWith("data: ")) data = line.slice(6);
  }
  return { event, data: data ? JSON.parse(data) : null, raw: chunk };
}

function collectSse(stream: AsyncGenerator<string>) {
  const events: ReturnType<typeof parseSseChunk>[] = [];
  const done = (async () => {
    for await (const chunk of stream) {
      events.push(parseSseChunk(chunk));
    }
  })();
  return {
    events,
    done,
    drain() {
      return events.splice(0, events.length);
    },
  };
}

it("multiplexes selected grid cameras and releases their leases on abort", async () => {
  vi.useFakeTimers();
  const entrance = new CctvCamera(async function* (signal) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (signal.aborted) return;
    yield Buffer.from("entrance-1");
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (signal.aborted) return;
    yield Buffer.from("entrance-2");
    await once(signal, "abort");
  });
  const checkout = new CctvCamera(async function* (signal) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (signal.aborted) return;
    yield Buffer.from("checkout-1");
    await once(signal, "abort");
  });
  const connectStockroom = vi.fn(async function* () {
    yield Buffer.from("stockroom");
  });
  const stockroom = new CctvCamera(connectStockroom);

  worker = new CctvWorker({
    cameras: new Map([
      ["entrance", makeCameraEntry("entrance", entrance)],
      ["checkout", makeCameraEntry("checkout", checkout)],
      ["stockroom", makeCameraEntry("stockroom", stockroom)],
    ]),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });

  await vi.advanceTimersByTimeAsync(0);
  expect(entrance.status()).toBe("idle");
  expect(checkout.status()).toBe("idle");

  const viewing = new AbortController();
  const sse = collectSse(
    worker.previewEvents(viewing.signal, {
      cameraIds: ["entrance", "checkout"],
      intervalMs: 200,
      keepAliveMs: 5000,
    }),
  );

  await vi.advanceTimersByTimeAsync(0);
  expect(connectStockroom).not.toHaveBeenCalled();
  expect(sse.drain().map((e) => (e.event ? { event: e.event, data: e.data } : e.raw))).toEqual([
    "retry: 2000\n\n",
    { event: "status", data: { cameraId: "entrance", status: "connecting" } },
    { event: "status", data: { cameraId: "checkout", status: "connecting" } },
  ]);

  await vi.advanceTimersByTimeAsync(200);
  expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
    { event: "status", data: { cameraId: "entrance", status: "live" } },
    {
      event: "frame",
      data: {
        cameraId: "entrance",
        capturedAt: expect.any(Number),
        mimeType: "image/jpeg",
        data: Buffer.from("entrance-1").toString("base64"),
      },
    },
    { event: "status", data: { cameraId: "checkout", status: "live" } },
    {
      event: "frame",
      data: {
        cameraId: "checkout",
        capturedAt: expect.any(Number),
        mimeType: "image/jpeg",
        data: Buffer.from("checkout-1").toString("base64"),
      },
    },
  ]);

  await vi.advanceTimersByTimeAsync(400);
  expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
    {
      event: "frame",
      data: {
        cameraId: "entrance",
        capturedAt: expect.any(Number),
        mimeType: "image/jpeg",
        data: Buffer.from("entrance-2").toString("base64"),
      },
    },
  ]);

  viewing.abort();
  await sse.done;
  entrance.tick(false, Date.now());
  checkout.tick(false, Date.now());
  await vi.advanceTimersByTimeAsync(0);
  expect(entrance.status()).toBe("idle");
  expect(checkout.status()).toBe("idle");
});

it("emits retrying status when a camera drops and re-emits frame on recovery", async () => {
  vi.useFakeTimers();
  let attempt = 0;
  const entrance = new CctvCamera(async function* (signal) {
    attempt++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (signal.aborted) return;
    yield Buffer.from("frame-1");
    if (attempt === 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return;
    }
    await once(signal, "abort");
  });

  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", entrance)]]),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(
    worker.previewEvents(viewing.signal, { intervalMs: 100, keepAliveMs: 10_000 }),
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.drain().map((e) => (e.event ? e.data : e.raw))).toEqual([
      "retry: 2000\n\n",
      { cameraId: "entrance", status: "connecting" },
    ]);

    await vi.advanceTimersByTimeAsync(100);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "entrance", status: "live" } },
      {
        event: "frame",
        data: {
          cameraId: "entrance",
          capturedAt: expect.any(Number),
          mimeType: "image/jpeg",
          data: Buffer.from("frame-1").toString("base64"),
        },
      },
    ]);

    await vi.advanceTimersByTimeAsync(100);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "entrance", status: "retrying" } },
    ]);

    await vi.advanceTimersByTimeAsync(2200);
    const recovered = sse.drain().map((e) => ({ event: e.event, data: e.data }));
    expect(recovered.at(-2)).toEqual({
      event: "status",
      data: { cameraId: "entrance", status: "live" },
    });
    expect(recovered.at(-1)).toEqual({
      event: "frame",
      data: {
        cameraId: "entrance",
        capturedAt: expect.any(Number),
        mimeType: "image/jpeg",
        data: Buffer.from("frame-1").toString("base64"),
      },
    });
  } finally {
    viewing.abort();
    await sse.done;
  }
});

it("reconciles SSE viewer leases across worker reloads", async () => {
  vi.useFakeTimers();
  const makeCam = (payload: string) =>
    new CctvCamera(async function* (signal) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (signal.aborted) return;
      yield Buffer.from(payload);
      await once(signal, "abort");
    });

  const camA = makeCam("cam-a");
  const camB = makeCam("cam-b-1");
  const camB2 = makeCam("cam-b-2");
  const camC = makeCam("cam-c");
  const cameras = new Map([
    ["a", makeCameraEntry("a", camA)],
    ["b", makeCameraEntry("b", camB)],
  ]);

  worker = new CctvWorker({
    cameras,
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(
    worker.previewEvents(viewing.signal, { intervalMs: 100, keepAliveMs: 10_000 }),
  );
  try {
    await vi.advanceTimersByTimeAsync(100);
    sse.drain();

    await worker.reload(() => {
      cameras.delete("a");
      cameras.set("b", makeCameraEntry("b", camB2));
      cameras.set("c", makeCameraEntry("c", camC));
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "b", status: "connecting" } },
      { event: "status", data: { cameraId: "c", status: "connecting" } },
    ]);

    camA.tick(false, Date.now());
    camB.tick(false, Date.now());
    await vi.advanceTimersByTimeAsync(0);
    expect(camA.status()).toBe("idle");
    expect(camB.status()).toBe("idle");

    await vi.advanceTimersByTimeAsync(100);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "b", status: "live" } },
      {
        event: "frame",
        data: {
          cameraId: "b",
          capturedAt: expect.any(Number),
          mimeType: "image/jpeg",
          data: Buffer.from("cam-b-2").toString("base64"),
        },
      },
      { event: "status", data: { cameraId: "c", status: "live" } },
      {
        event: "frame",
        data: {
          cameraId: "c",
          capturedAt: expect.any(Number),
          mimeType: "image/jpeg",
          data: Buffer.from("cam-c").toString("base64"),
        },
      },
    ]);
  } finally {
    viewing.abort();
    await sse.done;
    camA.close();
    camB.close();
    camB2.close();
    camC.close();
  }
});

it("emits keepalive comments when preview SSE stream is idle", async () => {
  vi.useFakeTimers();
  worker = new CctvWorker({
    cameras: new Map(),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(
    worker.previewEvents(viewing.signal, { intervalMs: 100, keepAliveMs: 250 }),
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.drain().map((e) => e.raw)).toEqual(["retry: 2000\n\n"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(sse.drain().map((e) => e.raw)).toEqual([": keepalive\n\n"]);
  } finally {
    viewing.abort();
    await sse.done;
  }
});

it("pushes consecutive MJPEG preview frames immediately without polling delay", async () => {
  vi.useFakeTimers();
  const camera = new CctvCamera(async function* (signal) {
    yield Buffer.from("frame-a");
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (signal.aborted) return;
    yield Buffer.from("frame-b");
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (signal.aborted) return;
    yield Buffer.from("frame-c");
    await once(signal, "abort");
  });

  const viewing = new AbortController();
  const stream = camera.preview(viewing.signal);
  try {
    const first = await stream.next();
    expect(String(first.value).split("\r\n").at(-2)).toBe("frame-a");

    const secondPromise = stream.next();
    await vi.advanceTimersByTimeAsync(30);
    expect(
      String((await secondPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("frame-b");

    const thirdPromise = stream.next();
    await vi.advanceTimersByTimeAsync(30);
    expect(
      String((await thirdPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("frame-c");
  } finally {
    viewing.abort();
    await stream.return(undefined);
    camera.close();
  }
});

it("streams main and grid packets separately while buffering main frames for clip encoding", async () => {
  vi.useFakeTimers();
  const entrance = new CctvCamera(async function* (signal) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (signal.aborted) return;
    yield { kind: "main", data: Buffer.from("main-1") };
    yield { kind: "grid", data: Buffer.from("grid-1") };
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (signal.aborted) return;
    yield { kind: "main", data: Buffer.from("main-2") };
    yield { kind: "grid", data: Buffer.from("grid-2") };
    await once(signal, "abort");
  });

  const encodeClip = vi.fn(async ({ frames }) => {
    expect(frames.map((f) => f.data.toString())).toEqual(["main-1", "main-2"]);
    return { videoMp4: Buffer.from("mp4"), overlayMode: "none" as const };
  });
  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", entrance)]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
    counter: { countWindow: async () => defaultDecision },
    encodeClip,
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(worker.previewEvents(viewing.signal, { cameraIds: ["entrance"] }));
  const mainSse = collectSse(worker.previewEvents(viewing.signal, { cameraId: "entrance" }));
  const mjpeg = entrance.preview(viewing.signal);
  try {
    await worker.control("start");
    await vi.advanceTimersByTimeAsync(0);
    sse.drain();

    const firstMjpegPromise = mjpeg.next();
    await vi.advanceTimersByTimeAsync(100);
    expect(
      String((await firstMjpegPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("main-1");
    expect(mainSse.events.find((e) => e.event === "frame")?.data).toMatchObject({
      cameraId: "entrance",
      data: Buffer.from("main-1").toString("base64"),
    });
    expect(sse.events.some((e) => e.event === "frame")).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "entrance", status: "live" } },
      {
        event: "frame",
        data: {
          cameraId: "entrance",
          capturedAt: expect.any(Number),
          mimeType: "image/jpeg",
          data: Buffer.from("grid-1").toString("base64"),
        },
      },
    ]);

    const secondMjpegPromise = mjpeg.next();
    await vi.advanceTimersByTimeAsync(500);
    expect(
      String((await secondMjpegPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("main-2");

    await vi.advanceTimersByTimeAsync(4500);
    expect(encodeClip).toHaveBeenCalledTimes(1);
  } finally {
    viewing.abort();
    await Promise.all([sse.done, mainSse.done, mjpeg.return(undefined)]);
  }
});

it("pushes worker status SSE updates on control, scoring, and reload without waking idle cameras", async () => {
  vi.useFakeTimers();
  const entrance = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("frame-1");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const cameras = new Map([["entrance", makeCameraEntry("entrance", entrance)]]);

  worker = new CctvWorker({
    cameras,
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
    counter: { countWindow: vi.fn(async () => defaultDecision) },
    encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "none" as const }),
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(entrance.status()).toBe("idle");

  const viewing = new AbortController();
  const sse = collectSse(
    worker.statusEvents(viewing.signal, { intervalMs: 5000, keepAliveMs: 20_000 }),
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    const initial = sse.drain();
    expect(initial.map((e) => e.event)).toEqual(["", "status"]);
    expect(initial[0]?.raw).toBe("retry: 2000\n\n");
    expect(initial[1]?.data).toMatchObject({
      state: "stopped",
      camera: "idle",
      latestWindow: null,
    });
    expect(entrance.status()).toBe("idle");

    await vi.advanceTimersByTimeAsync(2000);
    expect(sse.drain()).toEqual([]);

    await worker.control("start");
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.drain().at(-1)?.data).toMatchObject({ state: "running" });

    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.drain().at(-1)?.data).toMatchObject({
      state: "running",
      latestWindow: { status: "scored", entryCount: 3 },
    });

    await worker.reload(() => {
      cameras.delete("entrance");
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sse.drain().at(-1)?.data).toMatchObject({
      state: "stopped",
      camera: "unconfigured",
      cameras: [],
      latestWindow: null,
    });
  } finally {
    viewing.abort();
    await sse.done;
    entrance.close();
  }
});

it("emits status SSE keepalives and closes cleanly on worker shutdown", async () => {
  vi.useFakeTimers();
  worker = new CctvWorker({
    cameras: new Map(),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(
    worker.statusEvents(viewing.signal, { intervalMs: 100, keepAliveMs: 250 }),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(sse.drain().map((e) => e.event)).toEqual(["", "status"]);

  await vi.advanceTimersByTimeAsync(300);
  expect(sse.drain().map((e) => e.raw)).toEqual([": keepalive\n\n"]);

  worker.close();
  await sse.done;
});

it("keeps the current window when unrelated settings are saved", async () => {
  vi.useFakeTimers();
  let clipDurationSec = 10;
  const countWindow = vi.fn(async (_input: EntranceWindowDecisionInput) => defaultDecision);
  const camera = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  worker = new CctvWorker({
    cameras: new Map([["entrance", makeCameraEntry("entrance", camera)]]),
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec, clipOverlapSec: 1 }),
    counter: { countWindow },
    encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "none" }),
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");

  await vi.advanceTimersByTimeAsync(8000);
  await worker.reload(() => {});
  await vi.advanceTimersByTimeAsync(2250);
  expect(countWindow).toHaveBeenCalledTimes(1);

  await worker.reload(() => {
    clipDurationSec = 5;
  });
  await vi.advanceTimersByTimeAsync(5250);
  expect(countWindow).toHaveBeenCalledTimes(2);
  expect(countWindow.mock.calls[1]![0].clipDurationSec).toBe(5);
});

it("stops on boot when nothing can run anymore", async () => {
  vi.useFakeTimers();
  const save = vi.fn(async (_session: CountingSession) => {});
  const camera = new CctvCamera(async function* () {});
  worker = new CctvWorker({
    cameras: new Map([["lobby", makeCameraEntry("lobby", camera, { metadata: {} })]]),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "running", cameraId: null }),
    save,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.status().state).toBe("stopped");
  expect(save).toHaveBeenCalledExactlyOnceWith({ state: "stopped", cameraId: null });
});

it("saves the boot stop before a start that follows it", async () => {
  vi.useFakeTimers();
  const saved: string[] = [];
  let release = () => {};
  const save = vi.fn(async ({ state }: CountingSession) => {
    if (state === "stopped") await new Promise<void>((resolve) => (release = resolve));
    saved.push(state);
  });
  const cameras = new Map([
    ["door", makeCameraEntry("door", new CctvCamera(async function* () {}), { metadata: {} })],
  ]);
  worker = new CctvWorker({
    cameras,
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "running", cameraId: null }),
    save,
  });
  await vi.advanceTimersByTimeAsync(0);
  cameras.set("door", makeCameraEntry("door", new CctvCamera(async function* () {})));
  const started = worker.control("start");
  await vi.advanceTimersByTimeAsync(0);
  release();
  await started;
  expect(saved).toEqual(["stopped", "running"]);
});

it("restores a session that an older version paused as stopped", async () => {
  vi.useFakeTimers();
  worker = new CctvWorker({
    cameras: new Map([["door", makeCameraEntry("door", new CctvCamera(async function* () {}))]]),
    counter: { countWindow: async () => defaultDecision },
    load: async () => ({ state: "paused", cameraId: null }) as unknown as CountingSession,
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.status().state).toBe("stopped");
});
