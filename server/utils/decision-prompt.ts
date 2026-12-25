import type { FrameArea } from "#shared/types/frame-shape";
import { isBoxInsideFrame } from "#shared/utils/frame-shape";

export function stripJpegDataUrl(dataUrl?: string | null): string | null {
  if (!dataUrl) return null;
  const prefix = "data:image/jpeg;base64,";
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null;
}

export function formatBox({ box }: FrameArea): string {
  return `[x=${box.x.toFixed(2)}, y=${box.y.toFixed(2)}, w=${box.width.toFixed(2)}, h=${box.height.toFixed(2)}]`;
}

export function formatShape(name: string, { box, shape }: FrameArea): string[] {
  const outside = isBoxInsideFrame(box)
    ? []
    : [`The ${name} area reaches past the frame edge; judge only its visible part.`];
  if (shape?.type === "ellipse") {
    return [`The ${name} area is the ellipse inscribed in its box, not the whole box.`, ...outside];
  }
  if (shape?.type === "polygon") {
    const points = shape.points.map(({ x, y }) => `(${x.toFixed(2)}, ${y.toFixed(2)})`);
    return [
      `The ${name} area is the polygon ${points.join(", ")} inside its box, not the whole box.`,
      ...outside,
    ];
  }
  return outside;
}
