import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { CctvCamera, readCameraFrames } from "../../server/utils/cctv-camera";
import { CctvWorker, type CountingSession } from "../../server/utils/cctv-worker";
import type { ImageInput } from "../../server/utils/read-image";

const result = {
  count: 3,
  overLimit: false,
  rangeConfidence: 0.9,
  countConfidence: 0.9,
  overLimitConfidence: 0.9,
};

let worker: CctvWorker | undefined;
afterEach(() => {
  worker?.close();
  vi.useRealTimers();
});

it("counts without viewers, suppresses a late result after pause, and restores saved state", async () => {
  vi.useFakeTimers();
  let session: CountingSession = { state: "stopped", cameraId: null };
  const save = vi.fn(async (next: CountingSession) => {
    session = next;
  });
  const load = async () => session;
  let finishCount: ((value: typeof result) => void) | undefined;
  const count = vi.fn(
    (_frame: ImageInput, _signal?: AbortSignal) =>
      new Promise<typeof result>((resolve) => {
        finishCount = resolve;
      }),
  );
  const connect = vi.fn(async function* (signal: AbortSignal) {
    while (!signal.aborted) {
      yield Buffer.from("frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const options = () => ({
    cameras: new Map([["entrance", new CctvCamera(connect)]]),
    counter: { mode: "mock" as const, count },
    load,
    save,
  });

  worker = new CctvWorker(options());
  await vi.advanceTimersByTimeAsync(0);
  await expect(worker.control("pause")).rejects.toMatchObject({ statusCode: 409 });
  await worker.control("start");
  await worker.control("start");
  await vi.advanceTimersByTimeAsync(7500);
  expect(count).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
  finishCount?.(result);
  await vi.advanceTimersByTimeAsync(250);
  const latest = worker.status().latest;
  expect(latest?.count).toBe(3);
  expect(count).toHaveBeenCalledTimes(2);

  await worker.control("pause");
  expect(count.mock.calls[1]?.[1]?.aborted).toBe(true);
  finishCount?.({ ...result, count: 9 });
  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.status().latest).toEqual(latest);
  expect(count).toHaveBeenCalledTimes(2);

  await worker.control("resume");
  worker.close();
  worker = new CctvWorker(options());
  await vi.advanceTimersByTimeAsync(500);
  expect(worker.status().state).toBe("running");
  expect(count).toHaveBeenCalledTimes(3);
  await worker.control("stop");
  expect(worker.status()).toMatchObject({ state: "stopped", latest: null });
  expect(count.mock.calls[2]?.[1]?.aborted).toBe(true);
});

it("reconnects a lost camera while counting is active", async () => {
  vi.useFakeTimers();
  const connect = vi.fn(async function* (signal: AbortSignal) {
    if (connect.mock.calls.length === 1) return;
    yield Buffer.from("frame");
    if (!signal.aborted) await once(signal, "abort");
  });
  worker = new CctvWorker({
    cameras: new Map([["entrance", new CctvCamera(connect)]]),
    counter: { mode: "mock", count: async () => result },
    load: async () => ({ state: "running", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(500);
  expect(worker.status().camera).toBe("retrying");
  await vi.advanceTimersByTimeAsync(2000);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(worker.status()).toMatchObject({ camera: "live", latest: { count: 3 } });
});

it("previews both cameras and counts only the selected camera", async () => {
  vi.useFakeTimers();
  const source = (id: string) =>
    new CctvCamera(async function* (signal) {
      yield Buffer.from(id);
      if (!signal.aborted) await once(signal, "abort");
    });
  const count = vi.fn(async (_image: ImageInput) => result);
  const save = vi.fn(async (_session: CountingSession) => {});
  const entrance = source("entrance");
  const checkout = source("checkout");
  worker = new CctvWorker({
    cameras: new Map([
      ["entrance", entrance],
      ["checkout", checkout],
    ]),
    counter: { mode: "mock", count },
    load: async () => ({ state: "stopped", cameraId: null }),
    save,
  });
  await vi.advanceTimersByTimeAsync(0);
  await expect(worker.control("start")).rejects.toMatchObject({ statusCode: 400 });
  await expect(worker.control("start", "unknown")).rejects.toMatchObject({ statusCode: 404 });

  const viewing = new AbortController();
  const entrancePreview = entrance.preview(viewing.signal);
  const checkoutPreview = checkout.preview(viewing.signal);
  const frames = Promise.all([entrancePreview.next(), checkoutPreview.next()]);
  try {
    await worker.control("start", "checkout");
    await vi.advanceTimersByTimeAsync(500);
    expect((await frames).map(({ value }) => String(value).split("\r\n").at(-2))).toEqual([
      "entrance",
      "checkout",
    ]);
    expect(worker.status()).toMatchObject({ cameraId: "checkout", latest: { count: 3 } });
    expect(count).toHaveBeenCalledTimes(1);
    expect(count.mock.calls[0]?.[0].data.toString()).toBe("checkout");
    expect(save).toHaveBeenCalledWith({ state: "running", cameraId: "checkout" });
    await expect(worker.control("start", "entrance")).rejects.toMatchObject({ statusCode: 409 });
  } finally {
    viewing.abort();
    await Promise.all([entrancePreview.return(undefined), checkoutPreview.return(undefined)]);
  }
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

    // Stays warm while tick runs within the 15s snapshot window.
    await vi.advanceTimersByTimeAsync(5000);
    source.tick(false, Date.now());
    expect(source.status()).toBe("live");

    // Stops capturing once the keep-alive window expires.
    await vi.advanceTimersByTimeAsync(11_000);
    source.tick(false, Date.now());
    await vi.advanceTimersByTimeAsync(0);
    expect(source.status()).toBe("idle");

    // Returns null if no frame arrives before waitMs.
    deliverFrames = false;
    const timeoutSnap = source.snapshot(new AbortController().signal, 300);
    await vi.advanceTimersByTimeAsync(350);
    expect(await timeoutSnap).toBeNull();

    // Returns null immediately when signal is aborted.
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

it("multiplexes preview SSE status and frames for idle cameras and releases leases on abort", async () => {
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

  worker = new CctvWorker({
    cameras: new Map([
      ["entrance", entrance],
      ["checkout", checkout],
    ]),
    counter: { mode: "mock", count: async () => result },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });

  await vi.advanceTimersByTimeAsync(0);
  expect(entrance.status()).toBe("idle");
  expect(checkout.status()).toBe("idle");

  const viewing = new AbortController();
  const sse = collectSse(
    worker.previewEvents(viewing.signal, { intervalMs: 200, keepAliveMs: 5000 }),
  );

  await vi.advanceTimersByTimeAsync(0);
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

  // At t=400ms only entrance delivered entrance-2 (at t=350ms); at t=600ms nothing new is emitted.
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
    cameras: new Map([["entrance", entrance]]),
    counter: { mode: "mock", count: async () => result },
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

    // Attempt 1 ends at t=120ms, so at t=200ms status transitions to retrying.
    await vi.advanceTimersByTimeAsync(100);
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      { event: "status", data: { cameraId: "entrance", status: "retrying" } },
    ]);

    // Reconnect starts after 2000ms backoff on worker tick (t=2250ms), delivering frame-1 at t=2270ms.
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
    ["a", camA],
    ["b", camB],
  ]);

  worker = new CctvWorker({
    cameras,
    counter: { mode: "mock", count: async () => result },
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
      cameras.set("b", camB2);
      cameras.set("c", camC);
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
    counter: { mode: "mock", count: async () => result },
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

it("streams grid packets via SSE at high default FPS while preview and counting use main", async () => {
  vi.useFakeTimers();
  const entrance = new CctvCamera(async function* (signal) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (signal.aborted) return;
    yield { kind: "main", data: Buffer.from("main-1") };
    yield { kind: "grid", data: Buffer.from("grid-1") };
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (signal.aborted) return;
    yield { kind: "main", data: Buffer.from("main-2") };
    yield { kind: "grid", data: Buffer.from("grid-2") };
    await once(signal, "abort");
  });

  const count = vi.fn(async (_image: ImageInput) => result);
  worker = new CctvWorker({
    cameras: new Map([["entrance", entrance]]),
    counter: { mode: "mock", count },
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);

  const viewing = new AbortController();
  const sse = collectSse(worker.previewEvents(viewing.signal));
  const mjpeg = entrance.preview(viewing.signal);
  try {
    await worker.control("start", "entrance");
    await vi.advanceTimersByTimeAsync(0);
    sse.drain();

    const firstMjpegPromise = mjpeg.next();
    await vi.advanceTimersByTimeAsync(50);
    expect(
      String((await firstMjpegPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("main-1");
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
    await vi.advanceTimersByTimeAsync(50);
    expect(
      String((await secondMjpegPromise).value)
        .split("\r\n")
        .at(-2),
    ).toBe("main-2");
    expect(sse.drain().map((e) => ({ event: e.event, data: e.data }))).toEqual([
      {
        event: "frame",
        data: {
          cameraId: "entrance",
          capturedAt: expect.any(Number),
          mimeType: "image/jpeg",
          data: Buffer.from("grid-2").toString("base64"),
        },
      },
    ]);

    await vi.advanceTimersByTimeAsync(200);
    expect(count).toHaveBeenCalledTimes(1);
    expect(count.mock.calls[0]?.[0].data.toString()).toBe("main-2");
  } finally {
    viewing.abort();
    await Promise.all([sse.done, mjpeg.return(undefined)]);
  }
});

it("pushes worker status SSE updates on control, counting, and reload without waking idle cameras", async () => {
  vi.useFakeTimers();
  const entrance = new CctvCamera(async function* (signal) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (signal.aborted) return;
    yield Buffer.from("frame-1");
    await once(signal, "abort");
  });
  const cameras = new Map([["entrance", entrance]]);

  worker = new CctvWorker({
    cameras,
    counter: { mode: "mock", count: vi.fn(async () => result) },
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
      cameraId: null,
      latest: null,
    });
    expect(entrance.status()).toBe("idle");

    await vi.advanceTimersByTimeAsync(2000);
    expect(sse.drain()).toEqual([]);

    await worker.control("start", "entrance");
    await vi.advanceTimersByTimeAsync(0);
    const started = sse.drain();
    expect(started.at(-1)?.data).toMatchObject({
      state: "running",
      cameraId: "entrance",
    });

    await vi.advanceTimersByTimeAsync(250);
    const counted = sse.drain();
    expect(counted.at(-1)?.data).toMatchObject({
      state: "running",
      cameraId: "entrance",
      latest: { ...result, capturedAt: expect.any(String) },
    });

    await worker.reload(() => {
      cameras.delete("entrance");
    });
    await vi.advanceTimersByTimeAsync(0);
    const reloaded = sse.drain();
    expect(reloaded.at(-1)?.data).toMatchObject({
      state: "stopped",
      camera: "unconfigured",
      cameras: [],
      latest: null,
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
    counter: { mode: "mock", count: async () => result },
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
