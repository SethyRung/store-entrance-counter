import type { EntranceLineConfig } from "~~/shared/types/counter";
import { getOutsideSide } from "~~/shared/utils/entrance-geometry";

export interface FrameCaptureOutput {
  dataBase64: string;
  dataUrl: string;
  imageData: ImageData;
  width: number;
  height: number;
}

export function captureVideoFrame(
  source: HTMLVideoElement | HTMLCanvasElement,
  config: EntranceLineConfig,
  maxWidth = 640,
): FrameCaptureOutput | null {
  const vw = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const vh = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!vw || !vh) return null;

  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, width, height);

  if (config.burnOverlayOnFrames) {
    drawLineOverlayOnCanvas(ctx, width, height, config);
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  const commaIdx = dataUrl.indexOf(",");
  const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  return { dataBase64, dataUrl, imageData, width, height };
}

function drawLineOverlayOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  config: EntranceLineConfig,
) {
  ctx.save();
  ctx.strokeStyle = "#10b981";
  ctx.lineWidth = Math.max(2, Math.round(width / 220));
  ctx.setLineDash([8, 6]);

  let lx1 = 0;
  let ly1 = 0;
  let lx2 = 0;
  let ly2 = 0;
  let insideX = width / 2;
  let insideY = height / 2;
  let outsideX = width / 2;
  let outsideY = height / 2;

  if (config.orientation === "horizontal") {
    const y = config.position * height;
    lx1 = config.spanStart * width;
    lx2 = config.spanEnd * width;
    ly1 = y;
    ly2 = y;
    const midX = (lx1 + lx2) / 2;
    const offset = Math.max(18, height * 0.08);
    insideX = midX;
    outsideX = midX;
    if (config.insideSide === "top") {
      insideY = Math.max(14, y - offset);
      outsideY = Math.min(height - 14, y + offset);
    } else {
      insideY = Math.min(height - 14, y + offset);
      outsideY = Math.max(14, y - offset);
    }
  } else {
    const x = config.position * width;
    lx1 = x;
    lx2 = x;
    ly1 = config.spanStart * height;
    ly2 = config.spanEnd * height;
    const midY = (ly1 + ly2) / 2;
    const offset = Math.max(40, width * 0.1);
    insideY = midY;
    outsideY = midY;
    if (config.insideSide === "left") {
      insideX = Math.max(36, x - offset);
      outsideX = Math.min(width - 36, x + offset);
    } else {
      insideX = Math.min(width - 36, x + offset);
      outsideX = Math.max(36, x - offset);
    }
  }

  ctx.beginPath();
  ctx.moveTo(lx1, ly1);
  ctx.lineTo(lx2, ly2);
  ctx.stroke();

  ctx.setLineDash([]);
  drawLabelPill(ctx, "INSIDE", insideX, insideY, "#065f46", "#ecfdf5");
  drawLabelPill(
    ctx,
    `OUTSIDE (${getOutsideSide(config.insideSide).toUpperCase()})`,
    outsideX,
    outsideY,
    "#1e293b",
    "#f8fafc",
  );
  ctx.restore();
}

function drawLabelPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string,
  fg: string,
) {
  ctx.font = "bold 11px sans-serif";
  const metrics = ctx.measureText(text);
  const padX = 6;
  const w = metrics.width + padX * 2;
  const h = 18;
  ctx.fillStyle = bg;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 4);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy);
}

export function computeFrameMotionScore(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width?: number,
  height?: number,
  config?: EntranceLineConfig,
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let changed = 0;
  let samples = 0;

  if (width && height && config && a.length >= width * height * 4) {
    const bandHalf = 0.14;
    const minX =
      config.orientation === "horizontal"
        ? Math.max(0, Math.floor(config.spanStart * width))
        : Math.max(0, Math.floor((config.position - bandHalf) * width));
    const maxX =
      config.orientation === "horizontal"
        ? Math.min(width - 1, Math.ceil(config.spanEnd * width))
        : Math.min(width - 1, Math.ceil((config.position + bandHalf) * width));
    const minY =
      config.orientation === "horizontal"
        ? Math.max(0, Math.floor((config.position - bandHalf) * height))
        : Math.max(0, Math.floor(config.spanStart * height));
    const maxY =
      config.orientation === "horizontal"
        ? Math.min(height - 1, Math.ceil((config.position + bandHalf) * height))
        : Math.min(height - 1, Math.ceil(config.spanEnd * height));

    for (let y = minY; y <= maxY; y += 3) {
      for (let x = minX; x <= maxX; x += 3) {
        const i = (y * width + x) * 4;
        if (i + 2 >= len) continue;
        const lumA = (a[i]! * 77 + a[i + 1]! * 150 + a[i + 2]! * 29) >> 8;
        const lumB = (b[i]! * 77 + b[i + 1]! * 150 + b[i + 2]! * 29) >> 8;
        if (Math.abs(lumA - lumB) > 18) changed++;
        samples++;
      }
    }
    return samples > 0 ? changed / samples : 0;
  }

  // Subsample every 8th pixel (32 bytes) to stay well under 1ms per frame check.
  for (let i = 0; i < len; i += 32) {
    const lumA = (a[i]! * 77 + a[i + 1]! * 150 + a[i + 2]! * 29) >> 8;
    const lumB = (b[i]! * 77 + b[i + 1]! * 150 + b[i + 2]! * 29) >> 8;
    if (Math.abs(lumA - lumB) > 18) changed++;
    samples++;
  }
  return samples > 0 ? changed / samples : 0;
}

export function computeFrameObstructedScore(data: Uint8ClampedArray): number {
  const len = data.length;
  if (len === 0) return 0.02;

  let sum = 0;
  let sumSq = 0;
  let samples = 0;
  for (let i = 0; i < len; i += 64) {
    const lum = (data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8;
    sum += lum;
    sumSq += lum * lum;
    samples++;
  }
  if (samples === 0) return 0.02;
  const mean = sum / samples;
  const variance = Math.max(0, sumSq / samples - mean * mean);
  const stdDev = Math.sqrt(variance);
  return mean < 16 || stdDev < 7 ? 0.84 : 0.02;
}
