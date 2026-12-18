import type { InsideSide } from "../types/counter";

const OUTSIDE_SIDE_MAP: Record<InsideSide, InsideSide> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

export function getOutsideSide(insideSide: InsideSide): InsideSide {
  return OUTSIDE_SIDE_MAP[insideSide];
}
