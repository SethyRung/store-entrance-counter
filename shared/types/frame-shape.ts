/**
 * Coordinates are fractions of the frame's width and height, from 0 to 1. Areas may reach
 * `FRAME_MARGIN` past each edge, for objects the camera sees only partly.
 */
export interface FramePoint {
  x: number;
  y: number;
}

export interface FrameBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameArrow {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

/**
 * A rotated shape's half-axes: from its center to the middle of its right (`u`) and bottom (`v`)
 * sides. Kept as frame fractions, so they hold at any resolution.
 */
export interface FrameAxes {
  ux: number;
  uy: number;
  vx: number;
  vy: number;
}

export type FrameAreaOutline =
  | { type: "rectangle"; axes: FrameAxes }
  | { type: "ellipse"; axes?: FrameAxes }
  | { type: "polygon"; points: FramePoint[] };

export interface FrameArea {
  /** Bounds of the area. Without `shape`, the area is the box itself. */
  box: FrameBox;
  shape?: FrameAreaOutline;
}

export type FrameShape = FrameArea | FrameArrow;
export type FrameShapeType = "rectangle" | "ellipse" | "polygon" | "arrow";
