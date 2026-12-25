import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CctvCamera } from "#server/utils/cctv-camera";
import type { CapturePlan, Monitor, MonitorWindow } from "#server/utils/monitor";
import { MonitorRunner } from "#server/utils/monitor-runner";

const START = Date.UTC(2026, 11, 20, 10);

function makeMonitor(overrides: Partial<Monitor> = {}) {
  const camera = new CctvCamera(async function* () {});
  vi.spyOn(camera, "getBufferedFrames").mockImplementation((_from, to) => [
    { data: Buffer.from("frame"), capturedAt: to },
  ]);
  const windows: MonitorWindow[] = [];
  const monitor = {
    type: "test",
    isReady: () => true,
    cameras: () => [{ id: "cam", label: "Cam", camera }],
    config: () => ({}),
    capturePlan: (): CapturePlan => ({ kind: "clip", durationSec: 10, overlapSec: 2, fps: 3 }),
    discard: vi.fn(),
    begin: vi.fn(async (window: MonitorWindow) => {
      windows.push(window);
    }),
    analyze: vi.fn(async (): Promise<unknown> => "result"),
    complete: vi.fn(async () => {}),
    fail: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    ...overrides,
  } satisfies Monitor;
  return { monitor, windows };
}

const limits = { maxConcurrent: 1, maxPending: 1, onQueueChange: () => {} };
const offsets = (windows: MonitorWindow[]) =>
  windows.map(({ startMs, endMs }) => [startMs - START, endMs - START]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

it("keeps windows contiguous when ticks run late", async () => {
  const { monitor, windows } = makeMonitor();
  const runner = new MonitorRunner(monitor, { ...limits, maxConcurrent: 5 });
  runner.start(START);
  runner.tick(START + 9_999);
  runner.tick(START + 10_240);
  runner.tick(START + 20_130);
  await vi.advanceTimersByTimeAsync(0);

  expect(offsets(windows)).toEqual([
    [0, 10_000],
    [10_000, 20_000],
  ]);
  expect(windows.map((window) => window.overlapSec)).toEqual([0, 2]);
});

it("resumes from the current time after a long stall", async () => {
  const { monitor, windows } = makeMonitor();
  const runner = new MonitorRunner(monitor, { ...limits, maxConcurrent: 5 });
  runner.start(START);
  runner.tick(START + 65_000);
  runner.tick(START + 65_250);
  runner.tick(START + 75_000);
  await vi.advanceTimersByTimeAsync(0);

  expect(offsets(windows)).toEqual([
    [0, 10_000],
    [65_000, 75_000],
  ]);
});

it("captures the latest full-size frame for still plans and skips stale ones", async () => {
  const { monitor, windows } = makeMonitor({
    capturePlan: () => ({ kind: "still", intervalSec: 30 }),
  });
  const { camera } = monitor.cameras()[0]!;
  const frame = { data: Buffer.from("main"), capturedAt: START + 29_000 };
  camera.frame = frame;
  const runner = new MonitorRunner(monitor, limits);
  runner.start(START);
  expect(runner.bufferConfig()).toBeUndefined();

  let analyzed: unknown;
  monitor.analyze.mockImplementation(async (...args: unknown[]) => {
    analyzed = structuredClone((args[1] as { frames: unknown }[])[0]!.frames);
  });
  runner.tick(START + 30_100);
  await vi.advanceTimersByTimeAsync(0);
  expect(analyzed).toHaveLength(1);
  expect(camera.getBufferedFrames).not.toHaveBeenCalled();
  expect(offsets(windows)).toEqual([[30_100, 30_100]]);

  runner.tick(START + 60_000);
  expect(monitor.discard).toHaveBeenCalledExactlyOnceWith(expect.anything(), "skipped");
});

it("gives each monitor its own queue", async () => {
  const slow = makeMonitor({ analyze: () => new Promise(() => {}) });
  const fast = makeMonitor();
  const runners = [slow, fast].map(({ monitor }) => new MonitorRunner(monitor, limits));
  for (const runner of runners) runner.start(START);
  for (const now of [10_000, 20_000, 30_000]) {
    for (const runner of runners) runner.tick(START + now);
    await vi.advanceTimersByTimeAsync(0);
  }

  expect(slow.monitor.discard).toHaveBeenCalledExactlyOnceWith(expect.anything(), "dropped");
  expect(fast.monitor.complete).toHaveBeenCalledTimes(3);
  expect(fast.monitor.discard).not.toHaveBeenCalled();
});

it("reports failures and cancels unfinished windows on abort", async () => {
  const failure = new Error("Model unavailable");
  const failing = makeMonitor({
    analyze: async () => {
      throw failure;
    },
  });
  const failingRunner = new MonitorRunner(failing.monitor, limits);
  failingRunner.start(START);
  failingRunner.tick(START + 10_000);
  await vi.advanceTimersByTimeAsync(0);
  expect(failing.monitor.fail).toHaveBeenCalledExactlyOnceWith(failing.windows[0], failure);

  let finish = (_result: unknown) => {};
  const stopped = makeMonitor({
    analyze: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const stoppedRunner = new MonitorRunner(stopped.monitor, limits);
  stoppedRunner.start(START);
  stoppedRunner.tick(START + 10_000);
  await vi.advanceTimersByTimeAsync(0);
  stoppedRunner.abort();
  finish("late");
  await vi.advanceTimersByTimeAsync(0);
  expect(stopped.monitor.cancel).toHaveBeenCalledExactlyOnceWith(stopped.windows[0]);
  expect(stopped.monitor.complete).not.toHaveBeenCalled();
  expect(stoppedRunner.queueStatus).toEqual({ active: 0, pending: 0 });
});
