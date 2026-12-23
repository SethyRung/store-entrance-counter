import type { DoorwayGeometry } from "#shared/types/counter";

export const DOORWAY_OVERLAY_COLORS = {
  boxFill: "rgba(16, 185, 129, 0.16)",
  boxStroke: "#10b981",
  tagBg: "rgba(6, 78, 59, 0.85)",
  tagText: "#ecfdf5",
  arrow: "#f59e0b",
  inBg: "rgba(0, 0, 0, 0.72)",
  inText: "#fcd34d",
} as const;

export interface DoorwayOverlayLayout {
  width: number;
  height: number;
  strokeWidth: number;
  fontSize: number;
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  arrow: {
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
    inLabelX: number;
    inLabelY: number;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeDoorwayOverlayLayout(
  width: number,
  height: number,
  geometry: DoorwayGeometry,
): DoorwayOverlayLayout {
  const safeW = Math.max(2, Math.floor(width));
  const safeH = Math.max(2, Math.floor(height));
  const boxX = Math.round(clamp(geometry.box.x, 0, 1) * safeW);
  const boxY = Math.round(clamp(geometry.box.y, 0, 1) * safeH);
  const boxW = Math.max(4, Math.round(clamp(geometry.box.width, 0, 1) * safeW));
  const boxH = Math.max(4, Math.round(clamp(geometry.box.height, 0, 1) * safeH));

  const x1 = clamp(geometry.arrow.fromX, 0, 1) * safeW;
  const y1 = clamp(geometry.arrow.fromY, 0, 1) * safeH;
  const x2 = clamp(geometry.arrow.toX, 0, 1) * safeW;
  const y2 = clamp(geometry.arrow.toY, 0, 1) * safeH;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);

  const strokeWidth = Math.max(2, Math.round(safeH / 160));
  const fontSize = Math.max(12, Math.round(safeH / 26));
  const headSize = Math.max(10, Math.round(safeH / 28));
  const angle = Math.atan2(dy, dx);
  const shaftEndX = len > headSize ? x2 - Math.cos(angle) * (headSize * 0.65) : x2;
  const shaftEndY = len > headSize ? y2 - Math.sin(angle) * (headSize * 0.65) : y2;

  const p1x = x2 - Math.cos(angle - Math.PI / 6) * headSize;
  const p1y = y2 - Math.sin(angle - Math.PI / 6) * headSize;
  const p2x = x2 - Math.cos(angle + Math.PI / 6) * headSize;
  const p2y = y2 - Math.sin(angle + Math.PI / 6) * headSize;

  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  const inLabelX = clamp(midX, 18, safeW - 28);
  const inLabelY = clamp(midY - 8, fontSize + 4, safeH - 6);

  return {
    width: safeW,
    height: safeH,
    strokeWidth,
    fontSize,
    box: { x: boxX, y: boxY, width: boxW, height: boxH },
    arrow: {
      hasArrow: len >= 4,
      x1,
      y1,
      x2,
      y2,
      shaftEndX,
      shaftEndY,
      headPoints: [
        [x2, y2],
        [p1x, p1y],
        [p2x, p2y],
      ],
      midX,
      midY,
      inLabelX,
      inLabelY,
    },
  };
}
