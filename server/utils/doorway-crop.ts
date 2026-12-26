import type { DoorwayGeometry } from "#shared/types/counter";
import type { FrameArea, FrameBox, FramePoint } from "#shared/types/frame-shape";
import { clipBoxToFrame, framePointsBounds } from "#shared/utils/frame-shape";

/** Leaves room around the doorway to see people approach and walk away. */
const DOORWAY_ROOM = 2;
const MIN_CROP_SIZE = 0.4;
const MAX_CROP_SIZE = 0.9;

function corners({ x, y, width, height }: FrameBox): FramePoint[] {
  return [
    { x, y },
    { x: x + width, y: y + height },
  ];
}

/** The part of the picture around the doorway, or null when it already fills most of it. */
export function getDoorwayCrop({ box, arrow, inArea }: DoorwayGeometry): FrameBox | null {
  const marked = framePointsBounds([
    ...corners(clipBoxToFrame(box)),
    ...(inArea ? corners(clipBoxToFrame(inArea.box)) : []),
    ...(arrow
      ? [
          { x: arrow.fromX, y: arrow.fromY },
          { x: arrow.toX, y: arrow.toY },
        ]
      : []),
  ]);
  // One share for both sides keeps the picture's aspect ratio.
  const size = Math.max(MIN_CROP_SIZE, DOORWAY_ROOM * Math.max(marked.width, marked.height));
  if (size > MAX_CROP_SIZE) return null;
  const start = (from: number, length: number) =>
    Math.min(1 - size, Math.max(0, from + length / 2 - size / 2));
  return {
    x: start(marked.x, marked.width),
    y: start(marked.y, marked.height),
    width: size,
    height: size,
  };
}

/** Converts full-picture coordinates to coordinates in the cropped picture. */
export function cropDoorwayGeometry(geometry: DoorwayGeometry, crop: FrameBox): DoorwayGeometry {
  const toX = (x: number) => (x - crop.x) / crop.width;
  const toY = (y: number) => (y - crop.y) / crop.height;
  const cropArea = ({ box, shape }: FrameArea): FrameArea => {
    const cropped: FrameArea = {
      box: {
        x: toX(box.x),
        y: toY(box.y),
        width: box.width / crop.width,
        height: box.height / crop.height,
      },
    };
    if (shape?.type === "polygon") {
      const points = shape.points.map(({ x, y }) => ({ x: toX(x), y: toY(y) }));
      return { ...cropped, shape: { type: "polygon", points } };
    }
    if (!shape?.axes) return shape ? { ...cropped, shape } : cropped;
    const { ux, uy, vx, vy } = shape.axes;
    const axes = {
      ux: ux / crop.width,
      uy: uy / crop.height,
      vx: vx / crop.width,
      vy: vy / crop.height,
    };
    return { ...cropped, shape: { ...shape, axes } };
  };
  const { arrow, inArea } = geometry;
  return {
    ...cropArea(geometry),
    ...(arrow && {
      arrow: {
        fromX: toX(arrow.fromX),
        fromY: toY(arrow.fromY),
        toX: toX(arrow.toX),
        toY: toY(arrow.toY),
      },
    }),
    ...(inArea && { inArea: cropArea(inArea) }),
  };
}
