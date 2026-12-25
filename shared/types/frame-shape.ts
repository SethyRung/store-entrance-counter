/** All coordinates are fractions of the frame's width and height, from 0 to 1. */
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

export type FrameAreaOutline = { type: "ellipse" } | { type: "polygon"; points: FramePoint[] };

export interface FrameArea {
  /** Bounds of the area. Without `shape`, the area is the box itself. */
  box: FrameBox;
  shape?: FrameAreaOutline;
}

export type FrameShape = FrameArea | FrameArrow;
export type FrameShapeType = "rectangle" | "ellipse" | "polygon" | "arrow";
