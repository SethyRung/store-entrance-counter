import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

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

type Frame = { data: Buffer; capturedAt: number };

export class CctvCamera {
  frame?: Frame;
  #viewers = 0;
  #snapshotUntil = 0;
  #closed = false;
  #capture?: AbortController;
  #deadline = 0;
  #reconnectAt = 0;

  constructor(private readonly connect: (signal: AbortSignal) => AsyncIterable<Buffer>) {}

  status() {
    if (this.frame) return "live";
    if (this.#reconnectAt > Date.now()) return "retrying";
    return this.#capture ? "connecting" : "idle";
  }

  tick(counting: boolean, now: number) {
    if (!counting && !this.#viewers && now >= this.#snapshotUntil) {
      this.#capture?.abort();
      this.frame = undefined;
      this.#reconnectAt = 0;
      return;
    }
    if (this.#capture && !this.#capture.signal.aborted && now >= this.#deadline) {
      this.frame = undefined;
      this.#reconnectAt = now + 2000;
      this.#capture.abort();
    }
    if (!this.#capture && now >= this.#reconnectAt) {
      this.#capture = new AbortController();
      this.#deadline = now + 12_000;
      void this.#readFrames(this.#capture.signal);
    }
  }

  async snapshot(signal: AbortSignal, waitMs = 6000): Promise<Buffer | null> {
    if (signal.aborted || this.#closed) return null;
    const deadline = Date.now() + waitMs;
    this.#snapshotUntil = Math.max(this.#snapshotUntil, Date.now() + 15_000);
    this.tick(false, Date.now());
    while (!signal.aborted && !this.#closed) {
      if (this.frame) return this.frame.data;
      if (Date.now() >= deadline) return null;
      try {
        await delay(100, undefined, { signal });
      } catch {
        return null;
      }
    }
    return null;
  }

  async *preview(signal: AbortSignal) {
    this.#viewers++;
    let lastFrame: Frame | undefined;
    try {
      while (!signal.aborted && !this.#closed) {
        const frame = this.frame;
        if (frame && frame !== lastFrame) {
          lastFrame = frame;
          const header = Buffer.from(
            `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.data.length}\r\n\r\n`,
          );
          yield Buffer.concat([header, frame.data, Buffer.from("\r\n")]);
        }
        await delay(125);
      }
    } finally {
      this.#viewers--;
    }
  }

  close() {
    this.#closed = true;
    this.#snapshotUntil = 0;
    this.#capture?.abort();
  }

  async #readFrames(signal: AbortSignal) {
    try {
      for await (const data of this.connect(signal)) {
        if (signal.aborted) break;
        const capturedAt = Date.now();
        this.frame = { data, capturedAt };
        this.#deadline = capturedAt + 12_000;
      }
    } catch {
      // Process errors can contain the configured camera URL.
    } finally {
      this.frame = undefined;
      this.#capture = undefined;
      if (!signal.aborted) this.#reconnectAt = Date.now() + 2000;
    }
  }
}

export async function* openCamera(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-rtsp_transport",
      "tcp",
      "-timeout",
      "8000000",
      "-i",
      url,
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      "fps=8,scale=-2:720",
      "-c:v",
      "mjpeg",
      "-threads",
      "2",
      "-f",
      "mpjpeg",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
    child.on("error", () => {});
  });
  const stop = () => child.kill("SIGKILL");
  signal.addEventListener("abort", stop, { once: true });
  try {
    yield* readCameraFrames(child.stdout);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
  }
}
