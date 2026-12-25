import type { TableZone, TableZoneKind } from "#shared/types/tables";
import { normalizeZoneName } from "#shared/utils/tables";
import { isFrameArrow, type FrameDrawing, type FrameShapeLayer } from "~/utils/frame-shape-editor";

const ZONE_STYLES = {
  table: { color: "#3b82f6", fill: "rgba(59, 130, 246, 0.14)", tagBg: "rgba(30, 58, 138, 0.9)" },
  queue: { color: "#84cc16", fill: "rgba(132, 204, 22, 0.14)", tagBg: "rgba(54, 83, 20, 0.9)" },
} as const;

/** A zone being edited, before its area is drawn. */
export type TableZoneDraft = Omit<TableZone, "area">;

export function createTableZoneDraft(
  kind: TableZoneKind,
  usedNames: readonly string[],
): TableZoneDraft {
  const id = `zone_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const used = new Set(usedNames.map(normalizeZoneName));
  const isUsed = (name: string) => used.has(normalizeZoneName(name));
  const label = kind === "queue" ? "Queue" : "Table";
  if (kind === "queue" && !isUsed(label)) return { id, kind, name: label };
  let number = 1;
  while (isUsed(`${label} ${number}`)) number++;
  return { id, kind, name: `${label} ${number}` };
}

export function tableZoneLayer({ id, name, kind }: TableZoneDraft): FrameShapeLayer {
  const label = name.trim() || "Unnamed";
  return {
    id,
    label,
    icon: kind === "queue" ? "i-lucide-users" : "i-lucide-utensils",
    target: kind === "queue" ? "area where customers wait" : "table and its seats",
    shapes: ["polygon", "rectangle", "ellipse"],
    style: { ...ZONE_STYLES[kind], tag: label, tagText: "#ffffff", tagPosition: "corner" },
  };
}

export function applyTableZoneDrawing(
  drafts: readonly TableZoneDraft[],
  drawing: FrameDrawing,
): TableZone[] {
  return drafts.flatMap(({ id, name, kind }) => {
    const area = drawing[id];
    return area && !isFrameArrow(area) ? { id, name: name.trim(), kind, area } : [];
  });
}
