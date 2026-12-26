import type { DoorwayGeometry } from "#shared/types/counter";
import { DOORWAY_OVERLAY_COLORS, computeDoorwayOverlayLayout } from "#shared/utils/doorway-overlay";
import { clipBoxToFrame, type FrameAreaLayout } from "#shared/utils/frame-shape";
import type { ClipOverlay } from "#server/utils/clip-encoder";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildAreaSvg(
  { box, shape }: FrameAreaLayout,
  strokeWidth: number,
  fill: string,
  stroke: string,
): string {
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"`;
  if (shape.type === "ellipse") {
    const rotation = shape.angle
      ? ` transform="rotate(${shape.angle.toFixed(2)} ${shape.cx} ${shape.cy})"`
      : "";
    return `<ellipse cx="${shape.cx}" cy="${shape.cy}" rx="${shape.rx}" ry="${shape.ry}" ${style}${rotation} />`;
  }
  if (shape.type === "polygon") {
    const points = shape.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    return `<polygon points="${points}" stroke-linejoin="round" ${style} />`;
  }
  return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" ${style} rx="4" />`;
}

function buildInLabelSvg(x: number, y: number, fontSize: number): string {
  return `<rect x="${(x - 14).toFixed(1)}" y="${(y - fontSize).toFixed(1)}" width="28" height="${fontSize + 4}" fill="${DOORWAY_OVERLAY_COLORS.inBg}" rx="3" />
  <text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="${DOORWAY_OVERLAY_COLORS.inText}" font-family="sans-serif" font-size="${fontSize}" font-weight="700">IN</text>`;
}

export function buildDoorwayOverlaySvg(
  width: number,
  height: number,
  geometry: DoorwayGeometry,
  label: string,
  tag = "DOOR",
): Buffer {
  const layout = computeDoorwayOverlayLayout(width, height, geometry);
  const { arrow, inArea, fontSize, strokeWidth } = layout;
  const box = clipBoxToFrame(layout.box, layout.width, layout.height);
  const inBox = inArea && clipBoxToFrame(inArea.box, layout.width, layout.height);

  const tagText = label ? `${tag} · ${label}` : tag;
  const tagWidth = Math.min(layout.width, tagText.length * Math.round(fontSize * 0.62) + 14);
  const tagX = Math.max(0, Math.min(box.x, layout.width - tagWidth));
  const tagY = Math.max(fontSize + 6, box.y - 6);
  const [p0, p1, p2] = arrow.headPoints;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
  ${inArea ? buildAreaSvg(inArea, strokeWidth, DOORWAY_OVERLAY_COLORS.inFill, DOORWAY_OVERLAY_COLORS.arrow) : ""}
  ${buildAreaSvg(layout, strokeWidth, DOORWAY_OVERLAY_COLORS.boxFill, DOORWAY_OVERLAY_COLORS.boxStroke)}
  <rect x="${tagX}" y="${Math.max(0, tagY - fontSize - 4)}" width="${tagWidth}" height="${fontSize + 6}" fill="${DOORWAY_OVERLAY_COLORS.tagBg}" rx="3" />
  <text x="${tagX + 6}" y="${tagY - 2}" fill="${DOORWAY_OVERLAY_COLORS.tagText}" font-family="sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(tagText)}</text>
  ${
    arrow.hasArrow
      ? `<line x1="${arrow.x1.toFixed(1)}" y1="${arrow.y1.toFixed(1)}" x2="${arrow.shaftEndX.toFixed(1)}" y2="${arrow.shaftEndY.toFixed(1)}" stroke="${DOORWAY_OVERLAY_COLORS.arrow}" stroke-width="${strokeWidth + 1}" stroke-linecap="round" />
  <polygon points="${p0[0].toFixed(1)},${p0[1].toFixed(1)} ${p1[0].toFixed(1)},${p1[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}" fill="${DOORWAY_OVERLAY_COLORS.arrow}" />
  ${buildInLabelSvg(arrow.labelX, arrow.labelY, fontSize)}`
      : ""
  }
  ${inBox ? buildInLabelSvg(inBox.x + inBox.width / 2, inBox.y + inBox.height / 2 + fontSize / 2, fontSize) : ""}
</svg>`;

  return Buffer.from(svg, "utf8");
}

export function createDoorwayClipOverlay(
  geometry: DoorwayGeometry,
  label: string,
  tag?: string,
): ClipOverlay {
  return {
    renderSvg: (width, height) => buildDoorwayOverlaySvg(width, height, geometry, label, tag),
    fallback: { box: geometry.box, color: DOORWAY_OVERLAY_COLORS.boxStroke.replace("#", "0x") },
  };
}
