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
