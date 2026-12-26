import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FrameArea, FrameBox } from "#shared/types/frame-shape";
import { clipBoxToFrame } from "#shared/utils/frame-shape";
import type { CctvFrame } from "#server/utils/cctv-camera";

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

export type ClipOverlayMode = "svg" | "box_only" | "none";

export interface ClipOverlay {
  renderSvg: (width: number, height: number) => Buffer;
  /** Drawn by FFmpeg when the SVG can't be rendered. */
  fallback: { box: FrameArea["box"]; color: string };
}

export interface EncodedClipResult {
  videoMp4: Buffer;
  overlayMode: ClipOverlayMode;
}

export function readJpegDimensions(jpeg: Buffer): { width: number; height: number } | null {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 1 < jpeg.length) {
    if (jpeg[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < jpeg.length && jpeg[offset] === 0xff) offset++;
    if (offset >= jpeg.length) break;
    const marker = jpeg[offset++]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > jpeg.length) break;
    const segmentLength = jpeg.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > jpeg.length) break;
    if (SOF_MARKERS.has(marker) && offset + 7 <= jpeg.length) {
      const height = jpeg.readUInt16BE(offset + 3);
      const width = jpeg.readUInt16BE(offset + 5);
      if (width > 0 && height > 0) return { width, height };
    }
    offset += segmentLength;
  }
  return null;
}

export function resampleFramesToGrid(
  frames: readonly CctvFrame[],
  captureFromMs: number,
  windowEndMs: number,
  fps: number,
): CctvFrame[] {
  if (frames.length === 0) return [];
  const sorted =
    frames.length > 1 ? [...frames].sort((a, b) => a.capturedAt - b.capturedAt) : frames;
  const safeFps = Math.max(1, fps);
  const stepMs = 1000 / safeFps;
  const durationMs = Math.max(0, windowEndMs - captureFromMs);
  const slotCount = Math.max(1, Math.floor(durationMs / stepMs) + 1);

  const resampled: CctvFrame[] = [];
  let cursor = 0;
  for (let i = 0; i < slotCount; i++) {
    const slotTime = captureFromMs + i * stepMs;
    while (cursor + 1 < sorted.length && sorted[cursor + 1]!.capturedAt <= slotTime) {
      cursor++;
    }
    resampled.push({
      data: sorted[cursor]!.data,
      capturedAt: Math.round(slotTime),
    });
  }
  return resampled;
}

function renderSvgToPng(svg: Buffer, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const child = execFile(
      "rsvg-convert",
      ["--format=png"],
      { encoding: "buffer", timeout: 5000, maxBuffer: 8 * 1024 * 1024, killSignal: "SIGKILL" },
      (error, png) => {
        if (error) reject(error);
        else resolve(png);
      },
    );
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.once("exit", () => signal?.removeEventListener("abort", onAbort));
    child.stdin?.on("error", () => {});
    child.stdin?.end(svg);
  });
}

function runFfmpeg(
  args: string[],
  frames: readonly CctvFrame[],
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }

    const child = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
    const stderrChunks: Buffer[] = [];
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrChunks.length < 32) stderrChunks.push(chunk);
    });

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      child.kill("SIGKILL");
      finish(new Error("FFmpeg encoding aborted."));
    };
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("FFmpeg encoding timed out."));
    }, 45_000);

    signal?.addEventListener("abort", onAbort, { once: true });
    child.once("error", (err) => finish(err));
    child.once("close", (code) => {
      if (code === 0) finish();
      else {
        const msg = Buffer.concat(stderrChunks).toString("utf8").trim().slice(-300);
        finish(new Error(`FFmpeg exited with code ${code}${msg ? `: ${msg}` : ""}`));
      }
    });

    child.stdin.on("error", () => {});
    for (const frame of frames) {
      if (signal?.aborted || child.stdin.destroyed) break;
      child.stdin.write(frame.data);
    }
    child.stdin.end();
  });
}

export interface EncodeClipOptions {
  frames: readonly CctvFrame[];
  fps: number;
  overlapSec: number;
  captureFromMs?: number;
  windowEndMs?: number;
  /** The part of the picture to keep. The overlay is drawn on the cropped picture. */
  crop?: FrameBox | null;
  overlay?: ClipOverlay | null;
  signal?: AbortSignal;
}

export async function encodeAnnotatedClip(options: EncodeClipOptions): Promise<EncodedClipResult> {
  if (options.frames.length === 0) {
    throw new Error("Cannot encode a clip with zero frames.");
  }
  options.signal?.throwIfAborted();

  const startMs = options.captureFromMs ?? options.frames[0]!.capturedAt;
  const endMs = options.windowEndMs ?? options.frames.at(-1)!.capturedAt;
  const alignedFrames = resampleFramesToGrid(options.frames, startMs, endMs, options.fps);

  const id = randomUUID();
  const outPath = join(tmpdir(), `entrance-clip-${id}.mp4`);
  let overlayPath: string | null = null;
  let overlayMode: ClipOverlayMode = "none";

  const dims = readJpegDimensions(alignedFrames[0]!.data) ?? { width: 640, height: 360 };
  const toEven = (size: number) => Math.max(2, 2 * Math.floor(size / 2));
  const { crop } = options;
  const evenW = toEven(dims.width * (crop?.width ?? 1));
  const evenH = toEven(dims.height * (crop?.height ?? 1));
  const cropFilter = crop
    ? `crop=${evenW}:${evenH}:${Math.round(dims.width * crop.x)}:${Math.round(dims.height * crop.y)},`
    : "";

  try {
    if (options.overlay) {
      try {
        const png = await renderSvgToPng(options.overlay.renderSvg(evenW, evenH), options.signal);
        overlayPath = join(tmpdir(), `entrance-overlay-${id}.png`);
        await writeFile(overlayPath, png);
        overlayMode = "svg";
      } catch {
        overlayPath = null;
        overlayMode = "box_only";
      }
    }

    const buildArgs = (includeDrawtext: boolean) => {
      const args = [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-framerate",
        String(options.fps),
        "-i",
        "pipe:0",
      ];

      if (overlayPath) {
        args.push("-i", overlayPath);
      }

      const filters: string[] = [];
      const baseChain = `[0:v]${cropFilter}scale=trunc(iw/2)*2:trunc(ih/2)*2`;
      const drawtextChain = includeDrawtext ? buildPhaseDrawtextFilters(options.overlapSec) : "";

      if (overlayPath) {
        filters.push(`${baseChain}[base]`);
        if (drawtextChain) {
          filters.push(`[base][1:v]overlay=0:0,${drawtextChain}[out]`);
        } else {
          filters.push(`[base][1:v]overlay=0:0[out]`);
        }
      } else {
        const fallbackBox = options.overlay
          ? `,${buildFallbackDrawbox(evenW, evenH, options.overlay.fallback)}`
          : "";
        filters.push(`${baseChain}${fallbackBox}${drawtextChain ? `,${drawtextChain}` : ""}[out]`);
      }

      args.push(
        "-filter_complex",
        filters.join(";"),
        "-map",
        "[out]",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "28",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-y",
        outPath,
      );
      return args;
    };

    try {
      await runFfmpeg(buildArgs(true), alignedFrames, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      await runFfmpeg(buildArgs(false), alignedFrames, options.signal);
    }

    return {
      videoMp4: await readFile(outPath),
      overlayMode,
    };
  } finally {
    await Promise.allSettled([unlink(outPath), ...(overlayPath ? [unlink(overlayPath)] : [])]);
  }
}

function buildFallbackDrawbox(
  width: number,
  height: number,
  { box, color }: ClipOverlay["fallback"],
): string {
  const visible = clipBoxToFrame(box);
  const x = Math.round(visible.x * width);
  const y = Math.round(visible.y * height);
  const w = Math.max(4, Math.round(visible.width * width));
  const h = Math.max(4, Math.round(visible.height * height));
  return `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${color}@0.85:t=3`;
}

function buildPhaseDrawtextFilters(overlapSec: number): string {
  const parts: string[] = [];
  if (overlapSec > 0) {
    parts.push(
      `drawtext=text='CONTEXT':enable='lt(t,${overlapSec})':x=w-tw-10:y=10:fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.65:boxborderw=4`,
    );
  }
  parts.push(
    `drawtext=text='COUNT':enable='gte(t,${overlapSec})':x=w-tw-10:y=10:fontsize=16:fontcolor=lime:box=1:boxcolor=black@0.65:boxborderw=4`,
  );
  return parts.join(",");
}
