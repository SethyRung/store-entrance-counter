import type {
  FrameArea,
  FrameArrow,
  FrameAxes,
  FrameBox,
  FramePoint,
  FrameShape,
  FrameShapeType,
} from "#shared/types/frame-shape";
import {
  FRAME_MARGIN,
  MAX_POLYGON_POINTS,
  MIN_POLYGON_POINTS,
  clipBoxToFrame,
  frameAreaAxes,
  frameAreaPoint,
  frameAxesBounds,
  frameBoxCenter,
  framePointsBounds,
} from "#shared/utils/frame-shape";

export interface FrameShapeLayer {
  id: string;
  label: string;
  icon: string;
  /** What the user should mark, used in hints such as "Drag over the …". */
  target: string;
  arrowHint?: string;
  /** Shapes this layer accepts. The first one is preselected. */
  shapes: readonly [FrameShapeType, ...FrameShapeType[]];
  style: {
    color: string;
    fill: string;
    tag: string;
    tagBg: string;
    tagText: string;
    tagPosition: "corner" | "center";
  };
}

/** One shape per layer, keyed by layer ID. */
export type FrameDrawing = Readonly<Record<string, FrameShape | null>>;

type Side = -1 | 0 | 1;

export type FrameEditTarget = { layer: string } & (
  | { part: "body" | "from" | "to" | "rotate" }
  | { part: "resize"; x: Side; y: Side }
  | { part: "vertex" | "midpoint"; index: number }
);

/** A frame's size, normally the CSS pixels it is displayed at. */
export interface FrameSize {
  width: number;
  height: number;
}

export interface FrameHandle extends FramePoint {
  target: FrameEditTarget;
}

export const MIN_FRAME_SHAPE_SIZE = 0.03;
const ROTATE_HANDLE_DISTANCE = 28;
const ROTATE_SNAP = Math.PI / 12;

const RESIZE_SIDES: readonly [Side, Side][] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

const MIN_EDGE = -FRAME_MARGIN;
const MAX_EDGE = 1 + FRAME_MARGIN;

function isLargeEnough(box: FrameBox) {
  const visible = clipBoxToFrame(box);
  // Tolerate rounding so a shape resized to the minimum stays valid.
  const min = MIN_FRAME_SHAPE_SIZE - 1e-9;
  return visible.width >= min && visible.height >= min;
}

/** Keeps a shape within the margin, with enough of it in the frame to be seen. */
function clampBoxStart(start: number, size: number) {
  return clamp(
    start,
    Math.max(MIN_EDGE, MIN_FRAME_SHAPE_SIZE - size),
    Math.min(MAX_EDGE - size, 1 - MIN_FRAME_SHAPE_SIZE),
  );
}

export function isFrameArrow(shape: FrameShape): shape is FrameArrow {
  return "fromX" in shape;
}

export function frameShapeLabel(shape: FrameShape) {
  if (isFrameArrow(shape)) return "Arrow";
  return { rectangle: "Box", ellipse: "Ellipse", polygon: "Polygon" }[
    shape.shape?.type ?? "rectangle"
  ];
}

/** `squareAspect` is the frame's width / height; pass it to force equal sides in pixels. */
export function boxFromCorners(
  anchor: FramePoint,
  corner: FramePoint,
  squareAspect?: number,
): FrameBox {
  const left = corner.x < anchor.x;
  const up = corner.y < anchor.y;
  let width = Math.abs(corner.x - anchor.x);
  let height = Math.abs(corner.y - anchor.y);
  if (squareAspect) {
    height = Math.min(
      Math.max(width * squareAspect, height),
      (left ? anchor.x - MIN_EDGE : MAX_EDGE - anchor.x) * squareAspect,
      up ? anchor.y - MIN_EDGE : MAX_EDGE - anchor.y,
    );
    width = height / squareAspect;
  }
  return {
    x: left ? anchor.x - width : anchor.x,
    y: up ? anchor.y - height : anchor.y,
    width,
    height,
  };
}

export function createBoxArea(
  type: "rectangle" | "ellipse",
  from: FramePoint,
  to: FramePoint,
  squareAspect?: number,
): FrameArea | null {
  const box = boxFromCorners(from, to, squareAspect);
  if (!isLargeEnough(box)) return null;
  return type === "ellipse" ? { box, shape: { type } } : { box };
}

export function createPolygonArea(points: readonly FramePoint[]): FrameArea | null {
  if (points.length < MIN_POLYGON_POINTS || points.length > MAX_POLYGON_POINTS) return null;
  const box = framePointsBounds(points);
  if (!isLargeEnough(box)) return null;
  return { box, shape: { type: "polygon", points: points.map(({ x, y }) => ({ x, y })) } };
}

export function createArrow(from: FramePoint, to: FramePoint): FrameArrow | null {
  if (Math.hypot(to.x - from.x, to.y - from.y) < MIN_FRAME_SHAPE_SIZE) return null;
  return { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y };
}

function isInsideStage({ x, y }: FramePoint) {
  return x >= MIN_EDGE && x <= MAX_EDGE && y >= MIN_EDGE && y <= MAX_EDGE;
}

/** Sits above the shape, or below it when there is no room. */
function rotateHandle(layer: string, area: FrameArea, frame: FrameSize): FrameHandle {
  const center = frameBoxCenter(area.box);
  const [above, below] = [-1, 1].map((side) => {
    const anchor = frameAreaPoint(area, 0, side);
    const dx = (anchor.x - center.x) * frame.width;
    const dy = (anchor.y - center.y) * frame.height;
    const scale = ROTATE_HANDLE_DISTANCE / Math.hypot(dx, dy);
    return {
      x: anchor.x + (dx * scale) / frame.width,
      y: anchor.y + (dy * scale) / frame.height,
    };
  }) as [FramePoint, FramePoint];
  const place = isInsideStage(above) || !isInsideStage(below) ? above : below;
  return {
    x: clamp(place.x, MIN_EDGE, MAX_EDGE),
    y: clamp(place.y, MIN_EDGE, MAX_EDGE),
    target: { layer, part: "rotate" },
  };
}

function areaHandles(layer: string, area: FrameArea): FrameHandle[] {
  const { shape } = area;
  if (shape?.type !== "polygon") {
    return RESIZE_SIDES.map(([x, y]) => ({
      ...frameAreaPoint(area, x, y),
      target: { layer, part: "resize", x, y },
    }));
  }
  const { points } = shape;
  const handles: FrameHandle[] = points.map((point, index) => ({
    ...point,
    target: { layer, part: "vertex", index },
  }));
  if (points.length < MAX_POLYGON_POINTS) {
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length]!;
      handles.push({
        x: (point.x + next.x) / 2,
        y: (point.y + next.y) / 2,
        target: { layer, part: "midpoint", index },
      });
    });
  }
  return handles;
}

export function frameShapeHandles(drawing: FrameDrawing, frame: FrameSize): FrameHandle[] {
  return Object.entries(drawing).flatMap(([layer, shape]): FrameHandle[] => {
    if (!shape) return [];
    if (!isFrameArrow(shape)) {
      return [...areaHandles(layer, shape), rotateHandle(layer, shape, frame)];
    }
    return [
      { x: shape.fromX, y: shape.fromY, target: { layer, part: "from" } },
      { x: shape.toX, y: shape.toY, target: { layer, part: "to" } },
    ];
  });
}

function distanceToArrow(point: FramePoint, arrow: FrameArrow, width: number, height: number) {
  const px = (point.x - arrow.fromX) * width;
  const py = (point.y - arrow.fromY) * height;
  const dx = (arrow.toX - arrow.fromX) * width;
  const dy = (arrow.toY - arrow.fromY) * height;
  const t = clamp((px * dx + py * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - dx * t, py - dy * t);
}

/** Expresses a movement in units of the area's half-axes. */
function alongAxes({ ux, uy, vx, vy }: FrameAxes, dx: number, dy: number) {
  const determinant = ux * vy - uy * vx;
  return {
    along: (dx * vy - dy * vx) / determinant,
    down: (ux * dy - uy * dx) / determinant,
  };
}

function isInsideArea({ x, y }: FramePoint, area: FrameArea) {
  const { box, shape } = area;
  if (shape?.type === "polygon") {
    let inside = false;
    shape.points.forEach((a, index) => {
      const b = shape.points.at(index - 1)!;
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    });
    return inside;
  }
  const center = frameBoxCenter(box);
  const { along, down } = alongAxes(frameAreaAxes(area), x - center.x, y - center.y);
  return shape?.type === "ellipse"
    ? Math.hypot(along, down) <= 1
    : Math.abs(along) <= 1 && Math.abs(down) <= 1;
}

/**
 * `frame` and `radius` share a unit, normally the CSS pixels of the displayed frame.
 * With `handleLayer`, only that layer's handles can be hit.
 */
export function hitTestFrameShapes(
  point: FramePoint,
  drawing: FrameDrawing,
  frame: FrameSize,
  radius: number,
  handleLayer?: string,
): FrameEditTarget | null {
  let nearest: FrameEditTarget | null = null;
  let nearestDistance = radius;
  for (const handle of frameShapeHandles(drawing, frame)) {
    if (handleLayer !== undefined && handle.target.layer !== handleLayer) continue;
    const distance = Math.hypot(
      (handle.x - point.x) * frame.width,
      (handle.y - point.y) * frame.height,
    );
    if (distance < nearestDistance) {
      nearest = handle.target;
      nearestDistance = distance;
    }
  }
  if (nearest) return nearest;
  let body: FrameEditTarget | null = null;
  let bodySize = Infinity;
  for (const [layer, shape] of Object.entries(drawing)) {
    if (!shape) continue;
    // Prefer arrows, then the smaller area, so nested shapes stay reachable.
    let size: number;
    if (isFrameArrow(shape)) {
      if (distanceToArrow(point, shape, frame.width, frame.height) > radius * 0.75) continue;
      size = 0;
    } else {
      if (!isInsideArea(point, shape)) continue;
      size = shape.box.width * shape.box.height;
    }
    if (size < bodySize) {
      body = { layer, part: "body" };
      bodySize = size;
    }
  }
  return body;
}

function moveBox(box: FrameBox, dx: number, dy: number): FrameBox {
  return {
    ...box,
    x: clampBoxStart(box.x + dx, box.width),
    y: clampBoxStart(box.y + dy, box.height),
  };
}

function resizeBox(
  box: FrameBox,
  sideX: Side,
  sideY: Side,
  dx: number,
  dy: number,
  squareAspect?: number,
): FrameBox {
  let left = box.x;
  let top = box.y;
  let right = box.x + box.width;
  let bottom = box.y + box.height;
  if (sideX < 0) left = clamp(left + dx, MIN_EDGE, right - MIN_FRAME_SHAPE_SIZE);
  if (sideX > 0) right = clamp(right + dx, left + MIN_FRAME_SHAPE_SIZE, MAX_EDGE);
  if (sideY < 0) top = clamp(top + dy, MIN_EDGE, bottom - MIN_FRAME_SHAPE_SIZE);
  if (sideY > 0) bottom = clamp(bottom + dy, top + MIN_FRAME_SHAPE_SIZE, MAX_EDGE);

  if (squareAspect && sideX && sideY) {
    const square = boxFromCorners(
      { x: sideX < 0 ? right : left, y: sideY < 0 ? bottom : top },
      { x: sideX < 0 ? left : right, y: sideY < 0 ? top : bottom },
      squareAspect,
    );
    return isLargeEnough(square) ? square : box;
  }
  const resized = { x: left, y: top, width: right - left, height: bottom - top };
  return isLargeEnough(resized) ? resized : box;
}

function resizeRotated(
  area: FrameArea,
  type: "rectangle" | "ellipse",
  axes: FrameAxes,
  sideX: Side,
  sideY: Side,
  dx: number,
  dy: number,
  squareAspect?: number,
): FrameArea {
  const { ux, uy, vx, vy } = axes;
  const { along, down } = alongAxes(axes, dx, dy);
  const minScale = (x: number, y: number) => MIN_FRAME_SHAPE_SIZE / (2 * Math.hypot(x, y));
  let scaleU = Math.max(1 + (sideX * along) / 2, minScale(ux, uy));
  let scaleV = Math.max(1 + (sideY * down) / 2, minScale(vx, vy));
  if (squareAspect && sideX && sideY) {
    const lengthU = Math.hypot(ux * squareAspect, uy);
    const lengthV = Math.hypot(vx * squareAspect, vy);
    const length = Math.max(lengthU * scaleU, lengthV * scaleV);
    scaleU = length / lengthU;
    scaleV = length / lengthV;
  }
  const resizeBy = (share: number): FrameArea => {
    const growU = (scaleU - 1) * share;
    const growV = (scaleV - 1) * share;
    const next = {
      ux: ux * (1 + growU),
      uy: uy * (1 + growU),
      vx: vx * (1 + growV),
      vy: vy * (1 + growV),
    };
    // The opposite side stays in place.
    const center = frameAreaPoint(area, sideX * growU, sideY * growV);
    return { box: frameAxesBounds(type, next, center), shape: { type, axes: next } };
  };
  const fits = ({ box }: FrameArea) =>
    isLargeEnough(box) &&
    isInsideStage(box) &&
    isInsideStage({ x: box.x + box.width, y: box.y + box.height });
  if (fits(resizeBy(1))) return resizeBy(1);
  // Another corner would leave the margin, so go only as far as the shape fits.
  let share = 0;
  for (let step = 0.5; step > 0.001; step /= 2) {
    if (fits(resizeBy(share + step))) share += step;
  }
  return share ? resizeBy(share) : area;
}

/** `aspect` is the frame's width / height. Turns clockwise around the center. */
export function rotateFrameShape(shape: FrameShape, radians: number, aspect: number): FrameShape {
  if (isFrameArrow(shape)) return shape;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const turn = (x: number, y: number) => ({
    x: x * cos - (y * sin) / aspect,
    y: x * aspect * sin + y * cos,
  });
  const center = frameBoxCenter(shape.box);
  const outline = shape.shape;
  let points: FramePoint[] = [];
  let axes: FrameAxes | undefined;
  let bounds: FrameBox;
  if (outline?.type === "polygon") {
    points = outline.points.map((point) => {
      const { x, y } = turn(point.x - center.x, point.y - center.y);
      return { x: center.x + x, y: center.y + y };
    });
    bounds = framePointsBounds(points);
  } else {
    const { ux, uy, vx, vy } = frameAreaAxes(shape);
    const u = turn(ux, uy);
    const v = turn(vx, vy);
    axes = { ux: u.x, uy: u.y, vx: v.x, vy: v.y };
    bounds = frameAxesBounds(outline?.type ?? "rectangle", axes, center);
  }
  const maxSize = MAX_EDGE - MIN_EDGE;
  if (bounds.width > maxSize || bounds.height > maxSize) return shape;
  // Turning near an edge can push a corner past the margin.
  const box = moveBox(bounds, 0, 0);
  if (!isLargeEnough(box)) return shape;
  if (axes)
    return { box, shape: { type: outline?.type === "ellipse" ? "ellipse" : "rectangle", axes } };
  return (
    createPolygonArea(
      points.map(({ x, y }) => ({
        x: clamp(x + box.x - bounds.x, MIN_EDGE, MAX_EDGE),
        y: clamp(y + box.y - bounds.y, MIN_EDGE, MAX_EDGE),
      })),
    ) ?? shape
  );
}

/** Turns a shape by the angle a drag makes around its center. `snap` stops at every 15°. */
export function rotateFrameShapeByDrag(
  shape: FrameShape,
  from: FramePoint,
  to: FramePoint,
  aspect: number,
  snap: boolean,
): FrameShape {
  if (isFrameArrow(shape)) return shape;
  const center = frameBoxCenter(shape.box);
  const angle = (point: FramePoint) =>
    Math.atan2(point.y - center.y, (point.x - center.x) * aspect);
  let radians = angle(to) - angle(from);
  if (snap) {
    const { ux, uy } = frameAreaAxes(shape);
    const start = Math.atan2(uy, ux * aspect);
    radians = Math.round((start + radians) / ROTATE_SNAP) * ROTATE_SNAP - start;
  }
  return rotateFrameShape(shape, radians, aspect);
}

function moveArea(
  area: FrameArea,
  target: FrameEditTarget,
  dx: number,
  dy: number,
  squareAspect?: number,
): FrameArea {
  const { box, shape } = area;
  if (target.part === "body") {
    const moved = moveBox(box, dx, dy);
    if (shape?.type !== "polygon") return { ...area, box: moved };
    const points = shape.points.map(({ x, y }) => ({
      x: clamp(x + moved.x - box.x, MIN_EDGE, MAX_EDGE),
      y: clamp(y + moved.y - box.y, MIN_EDGE, MAX_EDGE),
    }));
    return createPolygonArea(points) ?? area;
  }
  if (target.part === "vertex" && shape?.type === "polygon") {
    const points = shape.points.map((point, index) =>
      index === target.index
        ? {
            x: clamp(point.x + dx, MIN_EDGE, MAX_EDGE),
            y: clamp(point.y + dy, MIN_EDGE, MAX_EDGE),
          }
        : point,
    );
    return createPolygonArea(points) ?? area;
  }
  if (target.part === "resize") {
    if (shape && shape.type !== "polygon" && shape.axes) {
      const { x, y } = target;
      return resizeRotated(area, shape.type, shape.axes, x, y, dx, dy, squareAspect);
    }
    return { ...area, box: resizeBox(box, target.x, target.y, dx, dy, squareAspect) };
  }
  return area;
}

function moveArrow(
  arrow: FrameArrow,
  part: FrameEditTarget["part"],
  dx: number,
  dy: number,
): FrameArrow {
  if (part === "body") {
    const x = clamp(dx, -Math.min(arrow.fromX, arrow.toX), 1 - Math.max(arrow.fromX, arrow.toX));
    const y = clamp(dy, -Math.min(arrow.fromY, arrow.toY), 1 - Math.max(arrow.fromY, arrow.toY));
    return {
      fromX: clamp(arrow.fromX + x, 0, 1),
      fromY: clamp(arrow.fromY + y, 0, 1),
      toX: clamp(arrow.toX + x, 0, 1),
      toY: clamp(arrow.toY + y, 0, 1),
    };
  }
  if (part !== "from" && part !== "to") return arrow;
  const from = { x: arrow.fromX, y: arrow.fromY };
  const to = { x: arrow.toX, y: arrow.toY };
  const end = part === "from" ? from : to;
  end.x = clamp(end.x + dx, 0, 1);
  end.y = clamp(end.y + dy, 0, 1);
  return createArrow(from, to) ?? arrow;
}

export function moveFrameTarget(
  drawing: FrameDrawing,
  target: FrameEditTarget,
  dx: number,
  dy: number,
  squareAspect?: number,
): FrameDrawing {
  const shape = drawing[target.layer];
  if (!shape) return drawing;
  return {
    ...drawing,
    [target.layer]: isFrameArrow(shape)
      ? moveArrow(shape, target.part, dx, dy)
      : moveArea(shape, target, dx, dy, squareAspect),
  };
}

export function insertPolygonPoint(area: FrameShape, afterIndex: number): FrameShape {
  if (isFrameArrow(area) || area.shape?.type !== "polygon") return area;
  const points = [...area.shape.points];
  const current = points[afterIndex];
  const next = points[(afterIndex + 1) % points.length];
  if (!current || !next) return area;
  points.splice(afterIndex + 1, 0, { x: (current.x + next.x) / 2, y: (current.y + next.y) / 2 });
  return createPolygonArea(points) ?? area;
}

export function removePolygonPoint(area: FrameShape, index: number): FrameShape {
  if (isFrameArrow(area) || area.shape?.type !== "polygon") return area;
  return createPolygonArea(area.shape.points.filter((_, i) => i !== index)) ?? area;
}
