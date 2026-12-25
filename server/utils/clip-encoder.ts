import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DoorwayGeometry } from "#shared/types/counter";
import { DOORWAY_OVERLAY_COLORS, computeDoorwayOverlayLayout } from "#shared/utils/doorway-overlay";
import type { FrameAreaLayout } from "#shared/utils/frame-shape";
import type { CctvFrame } from "#server/utils/cctv-camera";

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

export type ClipOverlayMode = "svg" | "box_only" | "none";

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

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

function buildAreaSvg(
  { box, shape }: FrameAreaLayout,
  strokeWidth: number,
  fill: string,
  stroke: string,
): string {
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"`;
  if (shape.type === "ellipse") {
    return `<ellipse cx="${shape.cx}" cy="${shape.cy}" rx="${shape.rx}" ry="${shape.ry}" ${style} />`;
  }
  if (shape.type === "polygon") {
    const points = shape.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    return `<polygon points="${points}" stroke-linejoin="round" ${style} />`;
  }
  return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" ${style} rx="4" />`;
}

function buildInLabelSvg(x: number, y: number, fontSize: number): string {
  return `<rect x="${(x - 14).toFixed(1)}" y="${(y - fontSize).toFixed(1)}" width="28" height="${fontSize + 4}" fill="${DOORWAY_OVERLAY_COLORS.inBg}" rx="3" />
  <text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="${DOORWAY_OVERLAY_COLORS.inText}" font-family="sans-serif" font-size="${fontSize}" font-weight="700">IN</text>`;
}

export function buildDoorwayOverlaySvg(
  width: number,
  height: number,
  geometry: DoorwayGeometry,
  label: string,
): Buffer {
  const layout = computeDoorwayOverlayLayout(width, height, geometry);
  const { box, arrow, inArea, fontSize, strokeWidth } = layout;

  const tagText = label ? `DOOR · ${label}` : "DOOR";
  const tagY = Math.max(fontSize + 6, box.y - 6);
  const [p0, p1, p2] = arrow.headPoints;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
  ${inArea ? buildAreaSvg(inArea, strokeWidth, DOORWAY_OVERLAY_COLORS.inFill, DOORWAY_OVERLAY_COLORS.arrow) : ""}
  ${buildAreaSvg(layout, strokeWidth, DOORWAY_OVERLAY_COLORS.boxFill, DOORWAY_OVERLAY_COLORS.boxStroke)}
  <rect x="${box.x}" y="${Math.max(0, tagY - fontSize - 4)}" width="${Math.min(layout.width - box.x, tagText.length * Math.round(fontSize * 0.62) + 14)}" height="${fontSize + 6}" fill="${DOORWAY_OVERLAY_COLORS.tagBg}" rx="3" />
  <text x="${box.x + 6}" y="${tagY - 2}" fill="${DOORWAY_OVERLAY_COLORS.tagText}" font-family="sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(tagText)}</text>
  ${
    arrow.hasArrow
      ? `<line x1="${arrow.x1.toFixed(1)}" y1="${arrow.y1.toFixed(1)}" x2="${arrow.shaftEndX.toFixed(1)}" y2="${arrow.shaftEndY.toFixed(1)}" stroke="${DOORWAY_OVERLAY_COLORS.arrow}" stroke-width="${strokeWidth + 1}" stroke-linecap="round" />
  <polygon points="${p0[0].toFixed(1)},${p0[1].toFixed(1)} ${p1[0].toFixed(1)},${p1[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}" fill="${DOORWAY_OVERLAY_COLORS.arrow}" />
  ${buildInLabelSvg(arrow.labelX, arrow.labelY, fontSize)}`
      : ""
  }
  ${inArea ? buildInLabelSvg(inArea.box.x + inArea.box.width / 2, inArea.box.y + inArea.box.height / 2 + fontSize / 2, fontSize) : ""}
</svg>`;

  return Buffer.from(svg, "utf8");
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
  cameraLabel: string;
  captureFromMs?: number;
  windowEndMs?: number;
  doorGeometry?: DoorwayGeometry | null;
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
  const evenW = Math.max(2, dims.width - (dims.width % 2));
  const evenH = Math.max(2, dims.height - (dims.height % 2));

  try {
    if (options.doorGeometry) {
      try {
        const svg = buildDoorwayOverlaySvg(evenW, evenH, options.doorGeometry, options.cameraLabel);
        const png = await renderSvgToPng(svg, options.signal);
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
      const baseChain = `[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2`;
      const drawtextChain = includeDrawtext ? buildPhaseDrawtextFilters(options.overlapSec) : "";

      if (overlayPath) {
        filters.push(`${baseChain}[base]`);
        if (drawtextChain) {
          filters.push(`[base][1:v]overlay=0:0,${drawtextChain}[out]`);
        } else {
          filters.push(`[base][1:v]overlay=0:0[out]`);
        }
      } else {
        const fallbackBox = options.doorGeometry
          ? `,${buildFallbackDrawbox(evenW, evenH, options.doorGeometry)}`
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

function buildFallbackDrawbox(width: number, height: number, geometry: DoorwayGeometry): string {
  const x = Math.round(clamp(geometry.box.x, 0, 1) * width);
  const y = Math.round(clamp(geometry.box.y, 0, 1) * height);
  const w = Math.max(4, Math.round(clamp(geometry.box.width, 0, 1) * width));
  const h = Math.max(4, Math.round(clamp(geometry.box.height, 0, 1) * height));
  return `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x10b981@0.85:t=3`;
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
