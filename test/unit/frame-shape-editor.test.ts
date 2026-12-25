import { describe, expect, it } from "vitest";
import type { FrameArea, FrameArrow } from "#shared/types/frame-shape";
import {
  MIN_FRAME_SHAPE_SIZE,
  createArrow,
  createBoxArea,
  createPolygonArea,
  hitTestFrameShapes,
  insertPolygonPoint,
  moveFrameTarget,
  removePolygonPoint,
} from "~/utils/frame-shape-editor";
import { doorwayGeometryToDrawing, drawingToDoorwayGeometry } from "~/utils/doorway-calibration";
import { FRAME_MARGIN, MAX_POLYGON_POINTS, frameAreaSchema } from "#shared/utils/frame-shape";
import { doorwayGeometrySchema } from "#shared/utils/settings";

const frame = { width: 800, height: 400 };
const arrow = { fromX: 0.1, fromY: 0.1, toX: 0.1, toY: 0.3 };
const triangle = createPolygonArea([
  { x: 0.4, y: 0.4 },
  { x: 0.8, y: 0.4 },
  { x: 0.4, y: 0.8 },
])!;

describe("drawing", () => {
  it("draws in any direction and ignores accidental clicks", () => {
    const area = createBoxArea("rectangle", { x: 0.6, y: 0.7 }, { x: 0.2, y: 0.3 })!;
    expect(area.box.x).toBeCloseTo(0.2);
    expect(area.box.y).toBeCloseTo(0.3);
    expect(area.shape).toBeUndefined();
    expect(createBoxArea("ellipse", { x: 0.5, y: 0.5 }, { x: 0.51, y: 0.51 })).toBeNull();
    expect(createArrow({ x: 0.5, y: 0.5 }, { x: 0.51, y: 0.5 })).toBeNull();
  });

  it("constrains to equal pixel sides without leaving the margin", () => {
    const { box } = createBoxArea("ellipse", { x: 0.5, y: 0.5 }, { x: 1, y: 0.6 }, 2)!;
    expect(box.width * frame.width).toBeCloseTo(box.height * frame.height);
    expect(box.y + box.height).toBeLessThanOrEqual(1 + FRAME_MARGIN);
  });

  it("rejects polygons that are flat or have too few or too many points", () => {
    expect(
      createPolygonArea([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ]),
    ).toBeNull();
    expect(
      createPolygonArea([
        { x: 0.1, y: 0.5 },
        { x: 0.5, y: 0.5 },
        { x: 0.9, y: 0.5 },
      ]),
    ).toBeNull();
    const many = Array.from({ length: MAX_POLYGON_POINTS + 1 }, (_, i) => ({
      x: i / MAX_POLYGON_POINTS,
      y: i % 2,
    }));
    expect(createPolygonArea(many)).toBeNull();
  });
});

describe("hit testing", () => {
  it("prefers the nearest handle, then the arrow, then the area", () => {
    const area = { box: { x: 0.4, y: 0.4, width: 0.4, height: 0.4 } };
    const hit = (x: number, y: number) => hitTestFrameShapes({ x, y }, { area, arrow }, frame, 12);
    expect(hit(0.805, 0.8)).toEqual({ layer: "area", part: "resize", x: 1, y: 1 });
    expect(hit(0.1, 0.3)).toEqual({ layer: "arrow", part: "to" });
    expect(hit(0.105, 0.2)).toEqual({ layer: "arrow", part: "body" });
    expect(hit(0.5, 0.5)).toEqual({ layer: "area", part: "body" });
    expect(hit(0.95, 0.1)).toBeNull();
  });

  it("can limit handles to the selected layer", () => {
    const back = { box: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } };
    const front = { box: { x: 0.5, y: 0.5, width: 0.4, height: 0.4 } };
    const hit = (layer: string) =>
      hitTestFrameShapes({ x: 0.5, y: 0.5 }, { back, front }, frame, 12, layer);
    expect(hit("front")).toEqual({ layer: "front", part: "resize", x: -1, y: -1 });
    expect(hit("back")).toEqual({ layer: "front", part: "body" });
  });

  it("uses the real outline of ellipses and polygons", () => {
    const ellipse = {
      box: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
      shape: { type: "ellipse" as const },
    };
    expect(
      hitTestFrameShapes({ x: 0.25, y: 0.25 }, { area: ellipse, arrow: null }, frame, 5),
    ).toBeNull();
    expect(
      hitTestFrameShapes({ x: 0.75, y: 0.75 }, { area: triangle, arrow: null }, frame, 5),
    ).toBeNull();
    expect(
      hitTestFrameShapes({ x: 0.5, y: 0.5 }, { area: triangle, arrow: null }, frame, 5),
    ).toEqual({
      layer: "area",
      part: "body",
    });
  });
});

describe("editing", () => {
  it("resizes from one side without collapsing or crossing over", () => {
    const area = { box: { x: 0.4, y: 0.4, width: 0.4, height: 0.4 } };
    const { box } = moveFrameTarget(
      { area, arrow },
      { layer: "area", part: "resize", x: -1, y: 0 },
      0.9,
      0.9,
    ).area as FrameArea;
    expect(box.width).toBeCloseTo(MIN_FRAME_SHAPE_SIZE);
    expect(box.x + box.width).toBeCloseTo(0.8);
    expect(box).toMatchObject({ y: 0.4 });
    expect(box.height).toBeCloseTo(0.4);
  });

  it("keeps moved areas within the margin, arrows in the frame, and both valid to save", () => {
    let drawing = { area: triangle, arrow } as Parameters<typeof moveFrameTarget>[0];
    drawing = moveFrameTarget(drawing, { layer: "area", part: "body" }, 5, 5);
    drawing = moveFrameTarget(drawing, { layer: "arrow", part: "body" }, -5, 5);
    expect((drawing.area as FrameArea).box.x + (drawing.area as FrameArea).box.width).toBeCloseTo(
      1 + FRAME_MARGIN,
    );
    expect(drawing.arrow).toMatchObject({ fromX: 0, toY: 1 });
    expect((drawing.arrow as FrameArrow).fromY).toBeCloseTo(0.8);
    expect(doorwayGeometrySchema.safeParse({ ...drawing.area, arrow: drawing.arrow }).success).toBe(
      true,
    );
  });

  it("adds, moves, and removes polygon points while updating bounds", () => {
    const inserted = insertPolygonPoint(triangle, 2);
    const moved = moveFrameTarget(
      { area: inserted, arrow: null },
      { layer: "area", part: "vertex", index: 3 },
      -0.2,
      0,
    ).area as FrameArea;
    expect(moved.box.x).toBeCloseTo(0.2);
    expect(removePolygonPoint(moved, 3)).toEqual(triangle);
    expect(removePolygonPoint(triangle, 0)).toBe(triangle);
  });
});

describe("areas past the frame edge", () => {
  const move = (area: FrameArea, dx: number, dy = 0) =>
    moveFrameTarget({ area }, { layer: "area", part: "body" }, dx, dy).area as FrameArea;

  it("keeps the full outline of a cut-off table", () => {
    const table = createBoxArea("ellipse", { x: -0.1, y: 0.4 }, { x: 0.2, y: 0.7 })!;
    expect(table.box.x).toBeCloseTo(-0.1);
    expect(table.box.width).toBeCloseTo(0.3);
    expect(frameAreaSchema.safeParse(table).success).toBe(true);
  });

  it("always leaves part of the area visible", () => {
    const small = createBoxArea("rectangle", { x: 0.1, y: 0.1 }, { x: 0.15, y: 0.15 })!;
    const moved = move(small, -5, -5);
    expect(moved.box.x + moved.box.width).toBeCloseTo(MIN_FRAME_SHAPE_SIZE);
    expect(frameAreaSchema.safeParse(moved).success).toBe(true);
    expect(createBoxArea("rectangle", { x: -0.15, y: 0.1 }, { x: -0.02, y: 0.3 })).toBeNull();

    const edge = { box: { x: -0.1, y: 0.4, width: 0.2, height: 0.2 } };
    const resize = { layer: "area", part: "resize", x: 1, y: 0 } as const;
    expect(moveFrameTarget({ area: edge }, resize, -0.15, 0).area).toEqual(edge);
  });

  it("accepts a point placed on the far edge of the margin", () => {
    // The editor's own arithmetic, which rounds to slightly more than 1.15.
    const edge = 1 * (1 + 2 * FRAME_MARGIN) - FRAME_MARGIN;
    expect(edge).toBeGreaterThan(1 + FRAME_MARGIN);
    const area = createPolygonArea([
      { x: 0.8, y: 0.8 },
      { x: edge, y: 0.8 },
      { x: edge, y: edge },
    ]);
    expect(frameAreaSchema.safeParse(area).success).toBe(true);
  });

  it("rejects saved areas that are hidden or beyond the margin", () => {
    const size = { y: 0.1, width: 0.1, height: 0.1 };
    expect(frameAreaSchema.safeParse({ box: { x: -0.12, ...size } }).success).toBe(false);
    expect(frameAreaSchema.safeParse({ box: { x: -0.2, ...size, width: 0.5 } }).success).toBe(
      false,
    );
  });
});

describe("overlapping layers", () => {
  const area = { box: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } };
  const drawing = { area, arrow: null, inArea: triangle };

  it("selects the smaller area and leaves other layers untouched", () => {
    expect(hitTestFrameShapes({ x: 0.5, y: 0.5 }, drawing, frame, 5)).toEqual({
      layer: "inArea",
      part: "body",
    });
    expect(hitTestFrameShapes({ x: 0.3, y: 0.3 }, drawing, frame, 5)).toEqual({
      layer: "area",
      part: "body",
    });
    const moved = moveFrameTarget(drawing, { layer: "inArea", part: "body" }, 0.1, 0);
    expect(moved.area).toBe(area);
    expect((moved.inArea as FrameArea).box.x).toBeCloseTo(0.5);
  });

  it("requires exactly one of an arrow or an IN area", () => {
    const valid = (extra: object) => doorwayGeometrySchema.safeParse({ ...area, ...extra }).success;
    expect(valid({ arrow })).toBe(true);
    expect(valid({ inArea: triangle })).toBe(true);
    expect(valid({})).toBe(false);
    expect(valid({ arrow, inArea: triangle })).toBe(false);
    expect(valid({ inArea: { ...triangle, box: area.box } })).toBe(false);
  });
});

describe("doorway calibration", () => {
  it("round-trips saved geometry through the generic editor", () => {
    const box = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
    for (const geometry of [
      { box, arrow },
      { ...triangle, inArea: { box, shape: { type: "ellipse" as const } } },
    ]) {
      expect(drawingToDoorwayGeometry(doorwayGeometryToDrawing(geometry))).toEqual(geometry);
    }
    expect(drawingToDoorwayGeometry({ door: { box }, in: null })).toBeNull();
    expect(drawingToDoorwayGeometry({ door: arrow, in: arrow })).toBeNull();
  });
});

describe("doorwayGeometrySchema", () => {
  it("accepts existing boxes and rejects polygons that disagree with their bounds", () => {
    const box = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
    expect(doorwayGeometrySchema.parse({ box, arrow })).toEqual({ box, arrow });
    expect(doorwayGeometrySchema.safeParse({ ...triangle, box, arrow }).success).toBe(false);
  });
});
