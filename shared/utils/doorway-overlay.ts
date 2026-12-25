import type { DoorwayGeometry } from "#shared/types/counter";
import {
  computeAreaLayout,
  computeArrowLayout,
  computeOverlayMetrics,
  type FrameAreaLayout,
  type FrameArrowLayout,
} from "#shared/utils/frame-shape";

export const DOORWAY_OVERLAY_COLORS = {
  boxFill: "rgba(16, 185, 129, 0.16)",
  boxStroke: "#10b981",
  tagBg: "rgba(6, 78, 59, 0.85)",
  tagText: "#ecfdf5",
  arrow: "#f59e0b",
  inFill: "rgba(245, 158, 11, 0.16)",
  inBg: "rgba(0, 0, 0, 0.72)",
  inText: "#fcd34d",
} as const;

export interface DoorwayOverlayLayout extends FrameAreaLayout {
  width: number;
  height: number;
  strokeWidth: number;
  fontSize: number;
  inArea: FrameAreaLayout | null;
  arrow: FrameArrowLayout;
}

export function computeDoorwayOverlayLayout(
  width: number,
  height: number,
  geometry: DoorwayGeometry,
): DoorwayOverlayLayout {
  const safeW = Math.max(2, Math.floor(width));
  const safeH = Math.max(2, Math.floor(height));
  return {
    width: safeW,
    height: safeH,
    ...computeOverlayMetrics(safeH),
    ...computeAreaLayout(geometry, safeW, safeH),
    inArea: geometry.inArea ? computeAreaLayout(geometry.inArea, safeW, safeH) : null,
    arrow: computeArrowLayout(
      geometry.arrow ?? { fromX: 0, fromY: 0, toX: 0, toY: 0 },
      safeW,
      safeH,
    ),
  };
}
