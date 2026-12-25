import type { DoorwayGeometry } from "#shared/types/counter";
import type { FrameArea } from "#shared/types/frame-shape";
import { DOORWAY_OVERLAY_COLORS } from "#shared/utils/doorway-overlay";
import {
  frameShapeLabel,
  isFrameArrow,
  type FrameDrawing,
  type FrameShapeLayer,
} from "~/utils/frame-shape-editor";

export const DOORWAY_LAYERS: readonly [FrameShapeLayer, ...FrameShapeLayer[]] = [
  {
    id: "door",
    label: "Doorway",
    icon: "i-lucide-door-open",
    target: "doorway threshold",
    shapes: ["rectangle", "ellipse", "polygon"],
    style: {
      color: DOORWAY_OVERLAY_COLORS.boxStroke,
      fill: DOORWAY_OVERLAY_COLORS.boxFill,
      tag: "DOOR",
      tagBg: DOORWAY_OVERLAY_COLORS.tagBg,
      tagText: DOORWAY_OVERLAY_COLORS.tagText,
      tagPosition: "corner",
    },
  },
  {
    id: "in",
    label: "IN",
    icon: "i-lucide-log-in",
    target: "area just inside the store",
    arrowHint: "Drag from outside the doorway INTO the store.",
    shapes: ["arrow", "rectangle", "ellipse", "polygon"],
    style: {
      color: DOORWAY_OVERLAY_COLORS.arrow,
      fill: DOORWAY_OVERLAY_COLORS.inFill,
      tag: "IN",
      tagBg: DOORWAY_OVERLAY_COLORS.inBg,
      tagText: DOORWAY_OVERLAY_COLORS.inText,
      tagPosition: "center",
    },
  },
];

export function doorwayGeometryToDrawing(geometry: DoorwayGeometry | null): FrameDrawing {
  if (!geometry) return { door: null, in: null };
  const { arrow, inArea, ...door } = geometry;
  return { door, in: arrow ?? inArea ?? null };
}

export function drawingToDoorwayGeometry(drawing: FrameDrawing): DoorwayGeometry | null {
  const { door, in: inside } = drawing;
  if (!door || !inside || isFrameArrow(door)) return null;
  return { ...door, ...(isFrameArrow(inside) ? { arrow: inside } : { inArea: inside }) };
}

export function doorwaySummary(geometry: DoorwayGeometry) {
  const describe = (area: FrameArea) =>
    `${frameShapeLabel(area)} (${area.box.x.toFixed(2)}, ${area.box.y.toFixed(2)})`;
  const { arrow, inArea } = geometry;
  if (arrow) {
    return `${describe(geometry)} · IN arrow to (${arrow.toX.toFixed(2)}, ${arrow.toY.toFixed(2)})`;
  }
  return inArea ? `${describe(geometry)} · IN ${describe(inArea)}` : describe(geometry);
}
