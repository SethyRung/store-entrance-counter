import { expect, it } from "vitest";
import { cropDoorwayGeometry, getDoorwayCrop } from "#server/utils/doorway-crop";
import { matchesShapeBounds } from "#shared/utils/frame-shape";

const arrow = { fromX: 0.8, fromY: 0.94, toX: 0.88, toY: 0.97 };

it("zooms in on a small doorway in the corner without leaving the picture", () => {
  const box = { x: 0.84, y: 0.91, width: 0.11, height: 0.1 };
  const crop = getDoorwayCrop({ box, arrow })!;
  expect(crop.width).toBe(0.4);
  expect(crop.height).toBe(0.4);
  expect(crop.y + crop.height).toBeCloseTo(1);
  expect(crop.x + crop.width).toBeLessThanOrEqual(1);

  const cropped = cropDoorwayGeometry({ box, arrow }, crop);
  expect(cropped.box.width).toBeCloseTo(0.275);
  expect(crop.x + cropped.box.x * crop.width).toBeCloseTo(box.x);
  expect(crop.y + cropped.arrow!.toY * crop.height).toBeCloseTo(arrow.toY);
});

it("keeps the IN area in view and leaves large doorways uncropped", () => {
  const box = { x: 0.1, y: 0.4, width: 0.1, height: 0.2 };
  const inArea = { box: { x: 0.3, y: 0.4, width: 0.1, height: 0.2 } };
  const crop = getDoorwayCrop({ box, inArea })!;
  expect(crop.x).toBeLessThanOrEqual(0.1);
  expect(crop.x + crop.width).toBeGreaterThanOrEqual(0.4);
  expect(getDoorwayCrop({ box: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, arrow })).toBeNull();
});

it("keeps polygons and rotated shapes matched to their box", () => {
  const box = { x: 0.3, y: 0.3, width: 0.2, height: 0.2 };
  const axes = { ux: 0.05, uy: 0.05, vx: -0.05, vy: 0.05 };
  const points = [
    { x: 0.3, y: 0.3 },
    { x: 0.5, y: 0.3 },
    { x: 0.4, y: 0.5 },
  ];
  const crop = { x: 0.2, y: 0.1, width: 0.5, height: 0.5 };
  for (const shape of [
    { type: "polygon" as const, points },
    { type: "rectangle" as const, axes },
  ]) {
    const cropped = cropDoorwayGeometry({ box, shape, inArea: { box, shape } }, crop);
    expect(matchesShapeBounds(cropped)).toBe(true);
    expect(matchesShapeBounds(cropped.inArea!)).toBe(true);
  }
});
