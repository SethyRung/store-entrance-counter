import { z } from "zod";
import type { FrameArea, FrameArrow, FrameBox, FramePoint } from "#shared/types/frame-shape";

export const MIN_POLYGON_POINTS = 3;
export const MAX_POLYGON_POINTS = 20;
/** How far an area may reach past each frame edge, as a fraction of the frame. */
export const FRAME_MARGIN = 0.15;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function framePointsBounds(points: readonly FramePoint[]): FrameBox {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The part of `box` inside a frame of the given size. */
export function clipBoxToFrame(box: FrameBox, width = 1, height = 1): FrameBox {
  const x = clamp(box.x, 0, width);
  const y = clamp(box.y, 0, height);
  return {
    x,
    y,
    width: clamp(box.x + box.width, 0, width) - x,
    height: clamp(box.y + box.height, 0, height) - y,
  };
}

export function isBoxInsideFrame({ x, y, width, height }: FrameBox): boolean {
  return x >= 0 && y >= 0 && x + width <= 1.001 && y + height <= 1.001;
}

const unitCoordinate = z.number().min(0).max(1);
// The editor's rounding can land just past the margin.
const MARGIN_TOLERANCE = 0.001;
const areaCoordinate = z
  .number()
  .min(-FRAME_MARGIN - MARGIN_TOLERANCE)
  .max(1 + FRAME_MARGIN + MARGIN_TOLERANCE);
const areaSize = z
  .number()
  .gt(0)
  .max(1 + 2 * (FRAME_MARGIN + MARGIN_TOLERANCE));
const maxAreaEdge = 1 + FRAME_MARGIN + MARGIN_TOLERANCE;

const areaOutlineSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ellipse") }),
  z.strictObject({
    type: z.literal("polygon"),
    points: z
      .array(z.strictObject({ x: areaCoordinate, y: areaCoordinate }))
      .min(MIN_POLYGON_POINTS, `Use at least ${MIN_POLYGON_POINTS} points.`)
      .max(MAX_POLYGON_POINTS, `Use at most ${MAX_POLYGON_POINTS} points.`),
  }),
]);

export const frameAreaFields = {
  box: z
    .strictObject({
      x: areaCoordinate,
      y: areaCoordinate,
      width: areaSize,
      height: areaSize,
    })
    .refine(
      (box) => box.x + box.width <= maxAreaEdge && box.y + box.height <= maxAreaEdge,
      "Area reaches too far outside the frame.",
    )
    .refine((box) => {
      const visible = clipBoxToFrame(box);
      return visible.width > 0 && visible.height > 0;
    }, "Area must be at least partly inside the frame."),
  shape: areaOutlineSchema.optional(),
};

export function matchesPolygonBounds({ box, shape }: FrameArea) {
  if (shape?.type !== "polygon") return true;
  const bounds = framePointsBounds(shape.points);
  return (["x", "y", "width", "height"] as const).every(
    (key) => Math.abs(bounds[key] - box[key]) <= 0.001,
  );
}

export const polygonBoundsError = {
  message: "Area box must match the polygon bounds.",
  path: ["box"],
};

export const frameAreaSchema = z
  .strictObject(frameAreaFields)
  .refine(matchesPolygonBounds, polygonBoundsError);

export const frameArrowSchema = z.strictObject({
  fromX: unitCoordinate,
  fromY: unitCoordinate,
  toX: unitCoordinate,
  toY: unitCoordinate,
});

export type FrameOutlineLayout =
  | { type: "rectangle" }
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { type: "polygon"; points: [number, number][] };

export interface FrameAreaLayout {
  box: FrameBox;
  shape: FrameOutlineLayout;
}

export interface FrameArrowLayout {
  hasArrow: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  shaftEndX: number;
  shaftEndY: number;
  headPoints: [[number, number], [number, number], [number, number]];
  midX: number;
  midY: number;
  labelX: number;
  labelY: number;
}

export function computeOverlayMetrics(height: number) {
  return {
    strokeWidth: Math.max(2, Math.round(height / 160)),
    fontSize: Math.max(12, Math.round(height / 26)),
  };
}

function computeOutlineLayout(
  shape: FrameArea["shape"],
  box: FrameBox,
  width: number,
  height: number,
): FrameOutlineLayout {
  if (shape?.type === "ellipse") {
    const rx = box.width / 2;
    const ry = box.height / 2;
    return { type: "ellipse", cx: box.x + rx, cy: box.y + ry, rx, ry };
  }
  if (shape?.type === "polygon") {
    return {
      type: "polygon",
      points: shape.points.map(({ x, y }) => [x * width, y * height]),
    };
  }
  return { type: "rectangle" };
}

export function computeAreaLayout(area: FrameArea, width: number, height: number): FrameAreaLayout {
  const box = {
    x: Math.round(area.box.x * width),
    y: Math.round(area.box.y * height),
    width: Math.max(4, Math.round(area.box.width * width)),
    height: Math.max(4, Math.round(area.box.height * height)),
  };
  return { box, shape: computeOutlineLayout(area.shape, box, width, height) };
}

export function computeArrowLayout(
  arrow: FrameArrow,
  width: number,
  height: number,
): FrameArrowLayout {
  const x1 = clamp(arrow.fromX, 0, 1) * width;
  const y1 = clamp(arrow.fromY, 0, 1) * height;
  const x2 = clamp(arrow.toX, 0, 1) * width;
  const y2 = clamp(arrow.toY, 0, 1) * height;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headSize = Math.max(10, Math.round(height / 28));
  const shaftInset = len > headSize ? headSize * 0.65 : 0;
  const headPoint = (offset: number): [number, number] => [
    x2 - Math.cos(angle + offset) * headSize,
    y2 - Math.sin(angle + offset) * headSize,
  ];
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  return {
    hasArrow: len >= 4,
    x1,
    y1,
    x2,
    y2,
    shaftEndX: x2 - Math.cos(angle) * shaftInset,
    shaftEndY: y2 - Math.sin(angle) * shaftInset,
    headPoints: [[x2, y2], headPoint(-Math.PI / 6), headPoint(Math.PI / 6)],
    midX,
    midY,
    labelX: clamp(midX, 18, width - 28),
    labelY: clamp(midY - 8, computeOverlayMetrics(height).fontSize + 4, height - 6),
  };
}
