import type { FrameArrow } from "#shared/types/frame-shape";
import {
  clipBoxToFrame,
  computeAreaLayout,
  computeArrowLayout,
  computeOverlayMetrics,
  type FrameAreaLayout,
} from "#shared/utils/frame-shape";
import { isFrameArrow, type FrameDrawing, type FrameShapeLayer } from "~/utils/frame-shape-editor";

type LayerStyle = FrameShapeLayer["style"];

function drawArea(
  ctx: CanvasRenderingContext2D,
  { box, shape }: FrameAreaLayout,
  strokeWidth: number,
  style: LayerStyle,
) {
  ctx.beginPath();
  if (shape.type === "ellipse") {
    ctx.ellipse(
      shape.cx,
      shape.cy,
      shape.rx,
      shape.ry,
      (shape.angle * Math.PI) / 180,
      0,
      Math.PI * 2,
    );
  } else if (shape.type === "polygon") {
    for (const [x, y] of shape.points) ctx.lineTo(x, y);
    ctx.closePath();
  } else {
    ctx.rect(box.x, box.y, box.width, box.height);
  }
  ctx.fillStyle = style.fill;
  ctx.fill();
  ctx.strokeStyle = style.color;
  ctx.lineWidth = strokeWidth;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function drawCenteredTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fontSize: number,
  style: LayerStyle,
) {
  ctx.font = `700 ${fontSize}px sans-serif`;
  const width = ctx.measureText(style.tag).width + 10;
  ctx.fillStyle = style.tagBg;
  ctx.fillRect(x - width / 2, y - fontSize - 4, width, fontSize + 4);
  ctx.fillStyle = style.tagText;
  ctx.textAlign = "center";
  ctx.fillText(style.tag, x, y - 6);
  ctx.textAlign = "left";
}

function drawCornerTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  frameWidth: number,
  fontSize: number,
  style: LayerStyle,
) {
  ctx.font = `700 ${fontSize}px sans-serif`;
  const width = ctx.measureText(style.tag).width + 12;
  const height = fontSize + 6;
  const left = Math.max(0, Math.min(x, frameWidth - width));
  const top = Math.max(0, y - height - 2);
  ctx.fillStyle = style.tagBg;
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = style.tagText;
  ctx.fillText(style.tag, left + 6, top + fontSize);
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  arrow: FrameArrow,
  width: number,
  height: number,
  style: LayerStyle,
) {
  const layout = computeArrowLayout(arrow, width, height);
  if (!layout.hasArrow) return;
  const { strokeWidth, fontSize } = computeOverlayMetrics(height);
  ctx.strokeStyle = style.color;
  ctx.lineWidth = strokeWidth + 1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(layout.x1, layout.y1);
  ctx.lineTo(layout.shaftEndX, layout.shaftEndY);
  ctx.stroke();

  ctx.fillStyle = style.color;
  ctx.beginPath();
  for (const [x, y] of layout.headPoints) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
  drawCenteredTag(ctx, layout.midX, layout.midY, fontSize, style);
}

export function drawFrameShapes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  layers: readonly FrameShapeLayer[],
  drawing: FrameDrawing,
) {
  const { strokeWidth, fontSize } = computeOverlayMetrics(height);
  // Earlier layers and arrows stay on top.
  for (const { id, style } of layers.toReversed()) {
    const shape = drawing[id];
    if (!shape || isFrameArrow(shape)) continue;
    const layout = computeAreaLayout(shape, width, height);
    const box = clipBoxToFrame(layout.box, width, height);
    drawArea(ctx, layout, strokeWidth, style);
    if (style.tagPosition === "corner") drawCornerTag(ctx, box.x, box.y, width, fontSize, style);
    else {
      const centerY = box.y + box.height / 2 + fontSize / 2 + 6;
      drawCenteredTag(ctx, box.x + box.width / 2, centerY, fontSize, style);
    }
  }
  for (const { id, style } of layers) {
    const shape = drawing[id];
    if (shape && isFrameArrow(shape)) drawArrow(ctx, shape, width, height, style);
  }
}
