import { spawn } from "node:child_process";
import type { Readable } from "node:stream";

const headerEnd = Buffer.from("\r\n\r\n");

export async function* readCameraFrames(chunks: AsyncIterable<Buffer>) {
  let pending = Buffer.alloc(0);
  let length = 0;
  for await (const chunk of chunks) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length) {
      if (!length) {
        const end = pending.indexOf(headerEnd);
        if (end === -1 && pending.length <= 1024) break;
        const header = pending.toString("ascii", 0, Math.min(end, 1024));
        length = Number(header.match(/(?:^|\r\n)Content-length: (\d+)$/im)?.[1]);
        if (end === -1 || !length || length > 8 * 1024 * 1024) {
          throw new Error("Invalid FFmpeg frame header.");
        }
        pending = pending.subarray(end + headerEnd.length);
      }
      if (pending.length < length) break;
      const frame = pending.subarray(0, length);
      pending = pending.subarray(length);
      length = 0;
      yield frame;
    }
  }
}

export type CctvFrame = { data: Buffer; capturedAt: number; base64?: string };
export type CctvCameraPacket = Buffer | { kind: "main" | "grid"; data: Buffer };
export type CameraBufferConfig = { fps: number; retentionMs: number };

export class CctvCamera {
  frame?: CctvFrame;
  gridFrame?: CctvFrame;
  #viewers = 0;
  #snapshotUntil = 0;
  #closed = false;
  #capture?: AbortController;
  #deadline = 0;
  #reconnectAt = 0;
  #waiters = new Set<() => void>();
  #buffer: CctvFrame[] = [];
  #lastBufferedAt = 0;
  #lastGridAt = 0;
  #bufferIntervalMs = 0;
  #bufferRetentionMs = 0;

  constructor(private readonly connect: (signal: AbortSignal) => AsyncIterable<CctvCameraPacket>) {}

  status() {
    if (this.frame) return "live";
    if (this.#reconnectAt > Date.now()) return "retrying";
    return this.#capture ? "connecting" : "idle";
  }

  #notify() {
    if (!this.#waiters.size) return;
    const waiters = Array.from(this.#waiters);
    this.#waiters.clear();
    for (const wake of waiters) wake();
  }

  #pruneBuffer(now: number) {
    if (!this.#buffer.length || this.#bufferRetentionMs <= 0) return;
    const cutoff = now - this.#bufferRetentionMs;
    while (this.#buffer.length > 0 && this.#buffer[0]!.capturedAt < cutoff) {
      this.#buffer.shift();
    }
  }

  #pushBufferedFrame(frame: CctvFrame) {
    if (this.#bufferIntervalMs <= 0) return;
    if (frame.capturedAt - this.#lastBufferedAt < this.#bufferIntervalMs) return;
    this.#lastBufferedAt = frame.capturedAt;
    this.#buffer.push(frame);
    this.#pruneBuffer(frame.capturedAt);
  }

  getBufferedFrames(fromMs: number, toMs: number): CctvFrame[] {
    return this.#buffer.filter((frame) => frame.capturedAt >= fromMs && frame.capturedAt <= toMs);
  }

  waitForUpdate(signal: AbortSignal, timeoutMs?: number): Promise<void> {
    if (signal.aborted || this.#closed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        this.#waiters.delete(done);
        signal.removeEventListener("abort", done);
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
      this.#waiters.add(done);
      signal.addEventListener("abort", done, { once: true });
      if (timeoutMs !== undefined) {
        timer = setTimeout(done, Math.max(0, timeoutMs));
      }
    });
  }

  #ensureCapturing(now: number) {
    if (!this.#capture && now >= this.#reconnectAt) {
      this.#capture = new AbortController();
      this.#deadline = now + 12_000;
      void this.#readFrames(this.#capture.signal);
    }
  }

  tick(counting: boolean, now: number, buffer?: CameraBufferConfig) {
    if (counting && buffer) {
      this.#bufferIntervalMs = Math.max(100, Math.floor(1000 / Math.max(1, buffer.fps)));
      this.#bufferRetentionMs = Math.max(1000, buffer.retentionMs);
      this.#pruneBuffer(now);
    } else {
      this.#buffer.length = 0;
      this.#lastBufferedAt = 0;
      this.#bufferIntervalMs = 0;
      this.#bufferRetentionMs = 0;
    }

    if (!counting && !this.#viewers && now >= this.#snapshotUntil) {
      this.#capture?.abort();
      this.frame = undefined;
      this.gridFrame = undefined;
      this.#reconnectAt = 0;
      this.#notify();
      return;
    }
    if (this.#capture && !this.#capture.signal.aborted && now >= this.#deadline) {
      this.frame = undefined;
      this.gridFrame = undefined;
      this.#reconnectAt = now + 2000;
      this.#capture.abort();
      this.#notify();
    }
    this.#ensureCapturing(now);
  }

  acquireViewer(): () => void {
    this.#viewers++;
    if (!this.#closed) this.#ensureCapturing(Date.now());
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#viewers = Math.max(0, this.#viewers - 1);
    };
  }

  async snapshot(signal: AbortSignal, waitMs = 6000): Promise<Buffer | null> {
    if (signal.aborted || this.#closed) return null;
    const deadline = Date.now() + waitMs;
    this.#snapshotUntil = Math.max(this.#snapshotUntil, Date.now() + 15_000);
    this.#ensureCapturing(Date.now());
    while (!signal.aborted && !this.#closed) {
      if (this.frame) return this.frame.data;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await this.waitForUpdate(signal, remaining);
    }
    return null;
  }

  async *preview(signal: AbortSignal) {
    if (signal.aborted || this.#closed) return;
    const release = this.acquireViewer();
    let lastFrame: CctvFrame | undefined;
    try {
      while (!signal.aborted && !this.#closed) {
        const frame = this.frame;
        if (frame && frame !== lastFrame) {
          lastFrame = frame;
          const header = Buffer.from(
            `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.data.length}\r\n\r\n`,
          );
          yield Buffer.concat([header, frame.data, Buffer.from("\r\n")]);
          continue;
        }
        await this.waitForUpdate(signal);
      }
    } finally {
      release();
    }
  }

  close() {
    this.#closed = true;
    this.#snapshotUntil = 0;
    this.#buffer.length = 0;
    this.#capture?.abort();
    this.#notify();
  }

  async #readFrames(signal: AbortSignal) {
    try {
      for await (const packet of this.connect(signal)) {
        if (signal.aborted) break;
        const capturedAt = Date.now();
        if (Buffer.isBuffer(packet) || packet.kind === "main") {
          const data = Buffer.isBuffer(packet) ? packet : packet.data;
          const frame: CctvFrame = { data, capturedAt };
          this.frame = frame;
          this.#deadline = capturedAt + 12_000;
          if (capturedAt - this.#lastGridAt > 1000) {
            this.#pushBufferedFrame(frame);
          }
        } else {
          const frame: CctvFrame = { data: packet.data, capturedAt };
          this.gridFrame = frame;
          this.#lastGridAt = capturedAt;
          this.#pushBufferedFrame(frame);
        }
        this.#notify();
      }
    } catch {
      // Process errors can contain the configured camera URL.
    } finally {
      this.frame = undefined;
      this.gridFrame = undefined;
      this.#capture = undefined;
      if (!signal.aborted) this.#reconnectAt = Date.now() + 2000;
      this.#notify();
    }
  }
}

function mergeCameraPipes(mainStream: AsyncIterable<Buffer>, gridStream: AsyncIterable<Buffer>) {
  const queue: CctvCameraPacket[] = [];
  let wake: (() => void) | undefined;
  let active = 2;
  let failure: unknown;
  let hasFailure = false;
  let finished = false;

  const notify = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };

  const pump = async (kind: "main" | "grid", stream: AsyncIterable<Buffer>) => {
    try {
      for await (const data of readCameraFrames(stream)) {
        if (finished) break;
        queue.push({ kind, data });
        notify();
      }
    } catch (error) {
      if (!hasFailure) {
        hasFailure = true;
        failure = error;
      }
    } finally {
      active--;
      notify();
    }
  };

  const done = Promise.allSettled([pump("main", mainStream), pump("grid", gridStream)]);
  const stream = (async function* () {
    try {
      while (active > 0 || queue.length > 0) {
        if (queue.length > 0) {
          yield queue.shift()!;
          continue;
        }
        if (hasFailure) throw failure;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      if (hasFailure) throw failure;
    } finally {
      finished = true;
      queue.length = 0;
    }
  })();

  return { stream, done };
}

export async function* openCamera(
  url: string,
  signal: AbortSignal,
): AsyncGenerator<CctvCameraPacket> {
  signal.throwIfAborted();
  const dualPipe = process.platform !== "win32";
  const args = [
    "-nostdin",
    "-filter_threads",
    "1",
    "-filter_complex_threads",
    "1",
    "-fflags",
    "nobuffer",
    "-flags",
    "low_delay",
    "-rtsp_transport",
    "tcp",
    "-timeout",
    "8000000",
    "-threads",
    "2",
    "-i",
    url,
    ...(dualPipe
      ? [
          "-filter_complex",
          "[0:v:0]fps=20,split=2[main_in][grid_in];[main_in]scale=-2:720[main];[grid_in]fps=15,scale=-2:360[grid]",
          "-map",
          "[main]",
          "-an",
          "-c:v",
          "mjpeg",
          "-q:v",
          "6",
          "-threads",
          "2",
          "-f",
          "mpjpeg",
          "pipe:1",
          "-map",
          "[grid]",
          "-an",
          "-c:v",
          "mjpeg",
          "-q:v",
          "8",
          "-threads",
          "2",
          "-f",
          "mpjpeg",
          "pipe:3",
        ]
      : [
          "-map",
          "0:v:0",
          "-an",
          "-vf",
          "fps=20,scale=-2:720",
          "-c:v",
          "mjpeg",
          "-q:v",
          "6",
          "-threads",
          "2",
          "-f",
          "mpjpeg",
          "pipe:1",
        ]),
  ];
  const child = spawn("ffmpeg", args, {
    stdio: dualPipe ? ["ignore", "pipe", "ignore", "pipe"] : ["ignore", "pipe", "ignore"],
  });
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
    child.on("error", () => {});
  });
  const stop = () => child.kill("SIGKILL");
  signal.addEventListener("abort", stop, { once: true });
  const gridPipe = dualPipe ? (child.stdio[3] as Readable | null) : null;
  let readers: Promise<unknown> | undefined;
  try {
    if (gridPipe && child.stdout) {
      const merged = mergeCameraPipes(child.stdout, gridPipe);
      readers = merged.done;
      yield* merged.stream;
    } else if (child.stdout) {
      yield* readCameraFrames(child.stdout);
    }
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
    await readers;
  }
}
