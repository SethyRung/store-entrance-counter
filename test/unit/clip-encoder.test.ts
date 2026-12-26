import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import type { FrameAreaOutline } from "#shared/types/frame-shape";
import {
  encodeAnnotatedClip,
  readJpegDimensions,
  resampleFramesToGrid,
} from "#server/utils/clip-encoder";
import {
  buildDoorwayOverlaySvg,
  createDoorwayClipOverlay,
} from "#server/utils/doorway-clip-overlay";

const execFileAsync = promisify(execFile);

async function makeSampleJpeg(width = 160, height = 120): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `color=c=navy:s=${width}x${height}:d=0.1`,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "pipe:1",
    ],
    { encoding: "buffer", maxBuffer: 2 * 1024 * 1024 },
  );
  return stdout;
}

describe("clip-encoder", () => {
  it("reads JPEG SOF dimensions and generates doorway overlay SVG", async () => {
    const jpeg = await makeSampleJpeg(320, 240);
    expect(readJpegDimensions(jpeg)).toEqual({ width: 320, height: 240 });
    expect(readJpegDimensions(Buffer.from("not-a-jpeg"))).toBeNull();

    const svg = buildDoorwayOverlaySvg(
      320,
      240,
      {
        box: { x: 0.2, y: 0.25, width: 0.4, height: 0.5 },
        arrow: { fromX: 0.4, fromY: 0.7, toX: 0.4, toY: 0.35 },
      },
      "Front <Door>",
    ).toString("utf8");

    expect(svg).toContain('width="320"');
    expect(svg).toContain('height="240"');
    expect(svg).toContain("DOOR · Front &lt;Door&gt;");
    expect(svg).toContain(">IN</text>");
  });

  it("draws ellipse and polygon doorway areas in the overlay", () => {
    const box = { x: 0.2, y: 0.25, width: 0.4, height: 0.5 };
    const arrow = { fromX: 0.4, fromY: 0.7, toX: 0.4, toY: 0.35 };
    const render = (shape: FrameAreaOutline) =>
      buildDoorwayOverlaySvg(320, 240, { box, shape, arrow }, "Front").toString("utf8");

    expect(render({ type: "ellipse" })).toContain('<ellipse cx="128" cy="120" rx="64" ry="60"');
    expect(render({ type: "ellipse", axes: { ux: 0, uy: 0.25, vx: -0.2, vy: 0 } })).toMatch(
      /<ellipse cx="128" cy="120" rx="60" ry="64" .*rotate\(90\.00 128 120\)/,
    );
    expect(
      render({
        type: "polygon",
        points: [
          { x: 0.2, y: 0.25 },
          { x: 0.6, y: 0.25 },
          { x: 0.4, y: 0.75 },
        ],
      }),
    ).toContain('<polygon points="64.0,60.0 192.0,60.0 128.0,180.0"');
  });

  it("keeps the real outline and a visible label for a doorway cut off by the frame", () => {
    const svg = buildDoorwayOverlaySvg(
      320,
      240,
      {
        box: { x: -0.1, y: 0.25, width: 0.4, height: 0.5 },
        shape: { type: "ellipse" },
        arrow: { fromX: 0.4, fromY: 0.7, toX: 0.4, toY: 0.35 },
      },
      "Front",
    ).toString("utf8");
    expect(svg).toContain('<ellipse cx="32" cy="120" rx="64" ry="60"');
    expect(svg).toContain('<text x="6"');
  });

  it("draws an IN area instead of an arrow", () => {
    const svg = buildDoorwayOverlaySvg(
      320,
      240,
      {
        box: { x: 0.2, y: 0.25, width: 0.4, height: 0.5 },
        inArea: { box: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, shape: { type: "ellipse" } },
      },
      "Front",
    ).toString("utf8");
    expect(svg).toContain('<ellipse cx="240" cy="180" rx="80" ry="60"');
    expect(svg).toContain(">IN</text>");
    expect(svg).not.toContain("<line");
  });

  it("resamples sparse frames onto a uniform wall-clock time grid using zero-order hold", () => {
    const frames = [
      { data: Buffer.from("f1"), capturedAt: 1200 },
      { data: Buffer.from("f2"), capturedAt: 2100 },
    ];
    const grid = resampleFramesToGrid(frames, 1000, 3000, 2);
    expect(grid.map((f) => [f.capturedAt, f.data.toString()])).toEqual([
      [1000, "f1"],
      [1500, "f1"],
      [2000, "f1"],
      [2500, "f2"],
      [3000, "f2"],
    ]);
  });

  it("encodes annotated JPEG frames into a valid MP4 clip with doorway overlay", async () => {
    const jpeg = await makeSampleJpeg(320, 240);
    const now = Date.now();
    const frames = [0, 333, 666, 1000, 1333, 1666].map((offset) => ({
      data: jpeg,
      capturedAt: now + offset,
    }));

    const result = await encodeAnnotatedClip({
      frames,
      fps: 3,
      overlapSec: 1,
      captureFromMs: now,
      windowEndMs: now + 1666,
      overlay: createDoorwayClipOverlay(
        {
          box: { x: 0.25, y: 0.2, width: 0.35, height: 0.6 },
          arrow: { fromX: 0.4, fromY: 0.75, toX: 0.4, toY: 0.35 },
        },
        "Outside Entrance",
      ),
    });

    expect(result.overlayMode).toBe("svg");
    expect(result.videoMp4.length).toBeGreaterThan(500);
    expect(result.videoMp4.subarray(4, 8).toString("ascii")).toBe("ftyp");
  });

  it("crops the clip before drawing the overlay", async () => {
    const jpeg = await makeSampleJpeg(320, 240);
    const renderSvg = vi.fn(() => Buffer.from("<svg/>"));
    const { videoMp4 } = await encodeAnnotatedClip({
      frames: [0, 500].map((capturedAt) => ({ data: jpeg, capturedAt })),
      fps: 2,
      overlapSec: 0,
      crop: { x: 0.6, y: 0.6, width: 0.4, height: 0.4 },
      overlay: {
        renderSvg,
        fallback: { box: { x: 0, y: 0, width: 1, height: 1 }, color: "0x10b981" },
      },
    });
    expect(renderSvg).toHaveBeenCalledWith(128, 96);
    // The MP4 track header ends with its size as 16.16 fixed-point numbers.
    const header = videoMp4.indexOf("tkhd") + 4;
    expect(videoMp4.readUInt32BE(header + 76) / 65536).toBe(128);
    expect(videoMp4.readUInt32BE(header + 80) / 65536).toBe(96);
  });
});
