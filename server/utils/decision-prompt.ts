import type { FrameArea, FramePoint } from "#shared/types/frame-shape";
import { frameAreaCorners, frameAreaPoint, isBoxInsideFrame } from "#shared/utils/frame-shape";

export function stripJpegDataUrl(dataUrl?: string | null): string | null {
  if (!dataUrl) return null;
  const prefix = "data:image/jpeg;base64,";
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null;
}

export function formatBox({ box }: FrameArea): string {
  return `[x=${box.x.toFixed(2)}, y=${box.y.toFixed(2)}, w=${box.width.toFixed(2)}, h=${box.height.toFixed(2)}]`;
}

export function formatShape(name: string, area: FrameArea): string[] {
  const { box, shape } = area;
  const outside = isBoxInsideFrame(box)
    ? []
    : [`The ${name} area reaches past the frame edge; judge only its visible part.`];
  const formatPoints = (points: FramePoint[]) =>
    points.map(({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`).join(", ");
  if (shape?.type === "ellipse" && shape.axes) {
    const ends = [
      frameAreaPoint(area, -1, 0),
      frameAreaPoint(area, 0, -1),
      frameAreaPoint(area, 1, 0),
      frameAreaPoint(area, 0, 1),
    ];
    return [
      `The ${name} area is a tilted ellipse whose axes end at ${formatPoints(ends)}, not the whole box.`,
      ...outside,
    ];
  }
  if (shape?.type === "ellipse") {
    return [`The ${name} area is the ellipse inscribed in its box, not the whole box.`, ...outside];
  }
  if (shape) {
    const points = shape.type === "polygon" ? shape.points : frameAreaCorners(area);
    return [
      `The ${name} area is the polygon ${formatPoints(points)} inside its box, not the whole box.`,
      ...outside,
    ];
  }
  return outside;
}
