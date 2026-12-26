import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CctvCamera } from "#server/utils/cctv-camera";
import { CctvWorker } from "#server/utils/cctv-worker";
import { createOrderCounter, type OrderWindowInput } from "#server/utils/count-orders";
import { EntranceMonitor } from "#server/utils/entrance-monitor";
import type { CameraRuntimeEntry } from "#server/utils/monitor";
import { DEFAULT_COUNTING_CONFIG, normalizeCameraMetadata } from "#shared/utils/settings";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    decisions = { create: decide };
  },
}));

const counterArea = { box: { x: 0.3, y: 0.4, width: 0.2, height: 0.2 } };
let worker: CctvWorker | undefined;

function cameraEntry(id: string, hasCounter: boolean): [string, CameraRuntimeEntry] {
  const camera = new CctvCamera(async function* (signal) {
    while (!signal.aborted) {
      yield Buffer.from("frame");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  const metadata = normalizeCameraMetadata({ counterArea: hasCounter ? counterArea : null });
  return [id, { id, label: id, camera, metadata }];
}

beforeEach(() => {
  decide.mockReset();
});

afterEach(() => {
  worker?.close();
  worker = undefined;
  vi.useRealTimers();
});

it("counts orders on whichever cameras have a counter, once for all of them", async () => {
  vi.useFakeTimers();
  const cameras = new Map([cameraEntry("till", true), cameraEntry("side", true)]);
  const countOrders = vi.fn(async (_input: OrderWindowInput) => ({ orders: 1, people: 2 }));
  const saveOrderCheck = vi.fn(async () => {});
  worker = new CctvWorker({
    cameras,
    countingConfig: () => ({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 5, clipOverlapSec: 0 }),
    counter: {},
    orderCounter: { countOrders },
    saveOrderCheck,
    encodeClip: async () => ({ videoMp4: Buffer.from("mp4"), overlayMode: "svg" }),
    load: async () => ({ state: "stopped", cameraId: null }),
    save: async () => {},
  });
  await vi.advanceTimersByTimeAsync(0);
  await worker.control("start");
  await vi.advanceTimersByTimeAsync(5250);
  const cameraIds = (call: number) =>
    countOrders.mock.calls[call]![0].clips.map(({ entry }) => entry.id);
  expect(countOrders).toHaveBeenCalledTimes(1);
  expect(cameraIds(0)).toEqual(["till", "side"]);
  expect(saveOrderCheck).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    expect.objectContaining({ orders: 1, people: 2 }),
  );

  // The counter moves to another camera in Settings while monitoring runs.
  await worker.reload(() => {
    for (const { camera } of cameras.values()) camera.close();
    cameras.clear();
    cameras.set(...cameraEntry("new", true));
    cameras.set(...cameraEntry("preview", false));
  });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(cameraIds(countOrders.mock.calls.length - 1)).toEqual(["new"]);
  expect(worker.status().orders).toMatchObject({ configured: true, error: null });

  await worker.reload(() => {
    cameras.get("new")!.metadata = normalizeCameraMetadata();
  });
  expect(worker.status()).toMatchObject({ state: "stopped", orders: { configured: false } });
});

const score = (level: number) => ({
  type: "score",
  confidence: 0.9,
  probabilities: { [level]: 0.9 },
});
const noul = (value: number) => ({ type: "noul", noul: value, confidence: 0.9 });

it("asks for finished orders and reads the answers", async () => {
  const { countOrders } = createOrderCounter({ geminiApiKey: "key" });
  const [, entry] = cameraEntry("till", true);
  const input: OrderWindowInput = {
    clips: [
      {
        entry,
        geometry: counterArea,
        crop: { x: 0.2, y: 0.3, width: 0.4, height: 0.4 },
        overlayMode: "svg",
        videoMp4: Buffer.from("mp4"),
      },
    ],
    clipDurationSec: 30,
    overlapSec: 1.5,
    videoResolution: "low",
    videoProcessing: "auto",
    minConfidence: 0.7,
  };
  const ask = (answers: object) => {
    decide.mockResolvedValueOnce({ answers });
    return countOrders!(input);
  };

  await expect(
    ask({ has_order: noul(0.9), order_count: score(2), customer_count: score(5) }),
  ).resolves.toEqual({ orders: 2, people: 5 });
  const text = JSON.stringify(decide.mock.lastCall![0].input);
  expect(text).toContain("Staff are not customers");
  expect(text).toContain("zoomed in on the counter");

  // Every order has at least one customer.
  await expect(ask({ has_order: noul(0.9), order_count: score(2) })).resolves.toEqual({
    orders: 2,
    people: 2,
  });
  await expect(
    ask({ has_order: noul(0.4), order_count: score(2), customer_count: score(2) }),
  ).resolves.toEqual({ orders: 0, people: 0 });
  await expect(ask({ has_order: noul(0.9) })).rejects.toMatchObject({ statusCode: 502 });
  await expect(ask({})).rejects.toMatchObject({ statusCode: 502 });
  expect(createOrderCounter({}).countOrders).toBeUndefined();
});

it("compares orders again once an entrance clip fails, is cancelled, or is discarded", async () => {
  const getDailyTraffic = vi.fn(async () => ({
    exits: 0,
    estimatedOccupancy: 0,
    orders: { orders: 0, people: 0 },
    missedWalkIns: 0,
    noRecentOrders: false,
  }));
  const config = DEFAULT_COUNTING_CONFIG;
  const monitor = new EntranceMonitor({
    cameras: new Map(),
    config: () => config,
    counter: () => ({}),
    encodeClip: vi.fn(),
    persistWindow: {
      create: async () => {},
      update: async () => {},
      complete: async () => undefined,
      getDailyTotal: async () => 0,
      getDailyTraffic,
    },
    onChange: () => {},
  });
  const window = {
    id: "w1",
    startMs: Date.now() - 30_000,
    endMs: Date.now(),
    captureFromMs: Date.now() - 30_000,
    overlapSec: 0,
    cameraIds: [],
    config,
    signal: new AbortController().signal,
  };
  await monitor.refreshToday();
  getDailyTraffic.mockClear();
  await monitor.begin(window);
  await monitor.fail(window, new Error("timeout"));
  expect(getDailyTraffic).toHaveBeenCalledTimes(1);
  await monitor.cancel(window);
  expect(getDailyTraffic).toHaveBeenCalledTimes(2);
  monitor.discard(window, "skipped");
  await vi.waitFor(() => expect(getDailyTraffic).toHaveBeenCalledTimes(3));
});
