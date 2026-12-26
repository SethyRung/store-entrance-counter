import { DOORWAY_OVERLAY_COLORS } from "#shared/utils/doorway-overlay";
import type { FrameShapeLayer } from "~/utils/frame-shape-editor";

export const COUNTER_LAYERS: readonly [FrameShapeLayer, ...FrameShapeLayer[]] = [
  {
    id: "counter",
    label: "Counter",
    icon: "i-lucide-shopping-bag",
    target: "place where customers stand to order and pay",
    shapes: ["polygon", "rectangle", "ellipse"],
    style: {
      color: DOORWAY_OVERLAY_COLORS.boxStroke,
      fill: DOORWAY_OVERLAY_COLORS.boxFill,
      tag: "COUNTER",
      tagBg: DOORWAY_OVERLAY_COLORS.tagBg,
      tagText: DOORWAY_OVERLAY_COLORS.tagText,
      tagPosition: "corner",
    },
  },
];
