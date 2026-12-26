<script setup lang="ts">
import type { FramePoint, FrameShape, FrameShapeType } from "#shared/types/frame-shape";

const props = withDefaults(
  defineProps<{
    layers: readonly [FrameShapeLayer, ...FrameShapeLayer[]];
    /** Width / height of the slotted image or video. Null shows the placeholder slot. */
    aspectRatio: number | null;
    disabled?: boolean;
    showShapes?: boolean;
    layersLabel?: string;
  }>(),
  { showShapes: true, layersLabel: "Areas" },
);

const model = defineModel<FrameDrawing>({ required: true });
/** True while a polygon is started but not closed. */
const drafting = defineModel<boolean>("drafting", { default: false });

type Tool = "edit" | FrameShapeType;

type Drag = {
  from: FramePoint;
  before: FrameDrawing;
  origin: FrameDrawing;
  target: FrameEditTarget | null;
};

const SHAPES: { value: FrameShapeType; label: string; icon: string }[] = [
  { value: "rectangle", label: "Rectangle", icon: "i-lucide-square" },
  { value: "ellipse", label: "Ellipse", icon: "i-lucide-circle" },
  { value: "polygon", label: "Polygon", icon: "i-lucide-pentagon" },
  { value: "arrow", label: "Arrow", icon: "i-lucide-arrow-up-right" },
];

const CANVAS_WIDTH = 1280;
const HANDLE_HIT_RADIUS = 12;
// lucide "rotate-cw", on a 24 x 24 grid.
const ROTATE_ICON_PATH = "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5";
// The canvas also covers the margin around the picture, so shapes can reach past its edges.
const STAGE_SCALE = 1 + 2 * FRAME_MARGIN;
const FRAME_INSET = `${(FRAME_MARGIN / STAGE_SCALE) * 100}%`;

const canvasRef = useTemplateRef<HTMLCanvasElement>("canvasRef");
const layerListRef = useTemplateRef<HTMLUListElement>("layerListRef");

// A parent-bound model updates only after the parent renders, so handlers use a local copy.
const drawing = shallowRef<FrameDrawing>(model.value);
const activeTool = ref<Tool>("edit");
const activeLayerId = ref(props.layers[0].id);
const polygonDraft = shallowRef<FramePoint[]>([]);
const pointer = shallowRef<FramePoint | null>(null);
const selected = shallowRef<FrameEditTarget | null>(null);
const hovered = shallowRef<FrameEditTarget | null>(null);

let drag: Drag | null = null;
let lastShape: FrameShapeType | null = null;

const interactive = computed(() => !props.disabled && props.aspectRatio !== null);
const drawnCount = computed(() => props.layers.filter((layer) => drawing.value[layer.id]).length);
const activeLayer = computed(() => layerById(activeLayerId.value));
const tools = computed<{ value: Tool; label: string; icon: string; disabled: boolean }[]>(() => [
  {
    value: "edit",
    label: "Select",
    icon: "i-lucide-mouse-pointer-2",
    disabled: !drawnCount.value,
  },
  ...SHAPES.filter(({ value }) => props.layers.some((layer) => layer.shapes.includes(value))).map(
    (shape) => ({ ...shape, disabled: !activeLayer.value.shapes.includes(shape.value) }),
  ),
]);

const toolHint = computed(() => {
  const { target, arrowHint } = activeLayer.value;
  switch (activeTool.value) {
    case "edit":
      return "Click a shape to select it. Drag a shape to move it or a handle to reshape it. Drag the round arrow, or press [ and ], to rotate it. Arrow keys nudge the selection; Delete removes it.";
    case "rectangle":
      return `Drag over the ${target}. Hold Shift for a square. It can reach past the picture edge.`;
    case "ellipse":
      return `Drag over the ${target}. Hold Shift for a circle. It can reach past the picture edge.`;
    case "polygon":
      return `Click each corner of the ${target}, then click the first point to close the shape. Backspace removes the last point.`;
    default:
      return arrowHint ?? "Drag in the direction the arrow should point.";
  }
});

const selectedPoint = computed(() => {
  const target = selected.value;
  if (activeTool.value !== "edit" || target?.part !== "vertex") return null;
  const shape = drawing.value[target.layer];
  if (!shape || isFrameArrow(shape) || shape.shape?.type !== "polygon") return null;
  return shape.shape.points.length > MIN_POLYGON_POINTS
    ? { layer: target.layer, index: target.index }
    : null;
});

const canvasCursor = computed(() => {
  if (!interactive.value) return "not-allowed";
  if (activeTool.value !== "edit") return "crosshair";
  const target = hovered.value;
  if (!target) return "default";
  if (target.part === "body") return "move";
  if (target.part === "rotate") return "grab";
  const shape = drawing.value[target.layer];
  const isRotated =
    shape && !isFrameArrow(shape) && shape.shape && "axes" in shape.shape && shape.shape.axes;
  if (target.part !== "resize" || isRotated) return "pointer";
  if (!target.x) return "ns-resize";
  if (!target.y) return "ew-resize";
  return target.x === target.y ? "nwse-resize" : "nesw-resize";
});

function layerById(id: string) {
  return props.layers.find((layer) => layer.id === id) ?? props.layers[0];
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function drawHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  fill: string,
  stroke: string,
) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = radius * 0.4;
  ctx.stroke();
}

function drawRotateHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  unit: number,
  color: string,
) {
  const iconScale = (18 / 24) * unit;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(iconScale, iconScale);
  ctx.translate(-12, -12);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowBlur = 3 * unit;
  ctx.stroke(new Path2D(ROTATE_ICON_PATH));
  ctx.restore();
}

function drawEditHandles(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const unit = displayScale();
  for (const { x, y, target } of frameShapeHandles(drawing.value, displayedFrame())) {
    // Handles on every shape would hide the picture and overlap each other.
    if (target.layer !== activeLayerId.value) continue;
    const color = layerById(target.layer).style.color;
    const isSelected = isSameTarget(target, selected.value);
    const radius = (target.part === "midpoint" ? 3 : 5) * unit;
    if (target.part === "rotate") {
      drawRotateHandle(ctx, x * width, y * height, unit, color);
      continue;
    }
    drawHandle(
      ctx,
      x * width,
      y * height,
      radius,
      isSelected ? color : "#ffffff",
      isSelected ? "#ffffff" : color,
    );
  }
}

function drawPolygonDraft(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const points = polygonDraft.value;
  if (!points.length) return;
  const unit = displayScale();
  const { color } = activeLayer.value.style;
  ctx.beginPath();
  for (const { x, y } of points) ctx.lineTo(x * width, y * height);
  if (pointer.value) ctx.lineTo(pointer.value.x * width, pointer.value.y * height);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * unit;
  ctx.setLineDash([6 * unit, 4 * unit]);
  ctx.stroke();
  ctx.setLineDash([]);
  points.forEach(({ x, y }, index) => {
    drawHandle(ctx, x * width, y * height, (index === 0 ? 7 : 4) * unit, "#ffffff", color);
  });
}

function drawCanvas() {
  const canvas = canvasRef.value;
  if (!canvas || !props.aspectRatio) return;
  const width = CANVAS_WIDTH;
  const height = Math.max(2, Math.round(width / props.aspectRatio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (!props.showShapes) return;
  const frameWidth = width / STAGE_SCALE;
  const frameHeight = height / STAGE_SCALE;
  ctx.save();
  ctx.translate(frameWidth * FRAME_MARGIN, frameHeight * FRAME_MARGIN);
  const visible = polygonDraft.value.length ? withShape(null) : drawing.value;
  drawFrameShapes(ctx, frameWidth, frameHeight, props.layers, visible);
  if (interactive.value) {
    if (activeTool.value === "edit") drawEditHandles(ctx, frameWidth, frameHeight);
    drawPolygonDraft(ctx, frameWidth, frameHeight);
  }
  ctx.restore();
}

/** The displayed picture's size, without the margin. */
function displayedFrame() {
  const { width, height } = canvasRef.value!.getBoundingClientRect();
  return { width: width / STAGE_SCALE, height: height / STAGE_SCALE };
}

function displayScale() {
  const canvas = canvasRef.value;
  const displayed = canvas?.getBoundingClientRect().width;
  return canvas && displayed ? canvas.width / displayed : 1;
}

function isSameTarget(a: FrameEditTarget, b: FrameEditTarget | null) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pointerCoords(event: PointerEvent) {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const point = {
    x: clamp01((event.clientX - rect.left) / rect.width) * STAGE_SCALE - FRAME_MARGIN,
    y: clamp01((event.clientY - rect.top) / rect.height) * STAGE_SCALE - FRAME_MARGIN,
  };
  // Arrows mark a direction in the picture, so they stay inside it.
  return activeTool.value === "arrow" ? { x: clamp01(point.x), y: clamp01(point.y) } : point;
}

function squareAspect(event: PointerEvent) {
  return event.shiftKey ? frameAspect() : undefined;
}

function frameAspect() {
  const { width, height } = displayedFrame();
  return width / height;
}

function isNear(a: FramePoint, b: FramePoint) {
  const frame = displayedFrame();
  return Math.hypot((a.x - b.x) * frame.width, (a.y - b.y) * frame.height) <= HANDLE_HIT_RADIUS;
}

function selectTool(tool: Tool) {
  if (tool !== "edit") lastShape = tool;
  activeTool.value = tool;
  polygonDraft.value = [];
  selected.value = null;
  hovered.value = null;
}

/** Selects a drawn shape for editing, or starts drawing a missing one. */
function selectLayer(id: string) {
  const previous = activeLayer.value;
  activeLayerId.value = id;
  if (drawing.value[id]) {
    selectTool("edit");
    selected.value = { layer: id, part: "body" };
    return;
  }
  const { shapes } = activeLayer.value;
  // Tables in a row are often the same shape; an IN arrow after a doorway box is not.
  const isSameKind = shapes.join() === previous.shapes.join();
  selectTool(isSameKind && lastShape && shapes.includes(lastShape) ? lastShape : shapes[0]);
}

function withShape(shape: FrameShape | null, base = drawing.value): FrameDrawing {
  return { ...base, [activeLayerId.value]: shape };
}

function finishDrawing() {
  const missing = props.layers.find((layer) => !drawing.value[layer.id]);
  selectLayer(missing?.id ?? activeLayerId.value);
}

function closePolygon() {
  const area = createPolygonArea(polygonDraft.value);
  if (!area) return;
  drawing.value = withShape(area);
  finishDrawing();
}

function addPolygonPoint(point: FramePoint) {
  const points = polygonDraft.value;
  const [first] = points;
  const last = points.at(-1);
  if (first && last && (isNear(point, first) || isNear(point, last))) {
    closePolygon();
  } else if (points.length < MAX_POLYGON_POINTS) {
    polygonDraft.value = [...points, point];
  }
}

function onPointerDown(event: PointerEvent) {
  if (!interactive.value || !event.isPrimary || event.button !== 0) return;
  const coords = pointerCoords(event);
  if (!coords) return;
  const canvas = event.currentTarget as HTMLCanvasElement;
  canvas.focus({ preventScroll: true });

  if (activeTool.value === "polygon") {
    pointer.value = coords;
    addPolygonPoint(coords);
    return;
  }

  let target: FrameEditTarget | null = null;
  const before = drawing.value;
  if (activeTool.value === "edit") {
    target = hitTestFrameShapes(
      coords,
      drawing.value,
      displayedFrame(),
      HANDLE_HIT_RADIUS,
      activeLayerId.value,
    );
    if (target?.part === "midpoint") {
      const { layer, index } = target;
      const shape = drawing.value[layer];
      if (shape) drawing.value = { ...drawing.value, [layer]: insertPolygonPoint(shape, index) };
      target = { layer, part: "vertex", index: index + 1 };
    }
    // The keyboard acts on the whole shape after a rotation.
    selected.value = target?.part === "rotate" ? { layer: target.layer, part: "body" } : target;
    if (!target) return;
    activeLayerId.value = target.layer;
  }
  canvas.setPointerCapture(event.pointerId);
  drag = { from: coords, before, origin: drawing.value, target };
}

function onPointerMove(event: PointerEvent) {
  if (!interactive.value || !event.isPrimary) return;
  const current = pointerCoords(event);
  if (!current) return;
  if (activeTool.value === "polygon") {
    pointer.value = current;
    return;
  }
  if (!drag) {
    if (activeTool.value === "edit") {
      hovered.value = hitTestFrameShapes(
        current,
        drawing.value,
        displayedFrame(),
        HANDLE_HIT_RADIUS,
        activeLayerId.value,
      );
    }
    return;
  }

  const { from, before, origin, target } = drag;
  const rotating = target?.part === "rotate" ? origin[target.layer] : null;
  if (target && rotating) {
    drawing.value = {
      ...origin,
      [target.layer]: rotateFrameShapeByDrag(
        rotating,
        from,
        current,
        frameAspect(),
        event.shiftKey,
      ),
    };
  } else if (target) {
    drawing.value = moveFrameTarget(
      origin,
      target,
      current.x - from.x,
      current.y - from.y,
      squareAspect(event),
    );
  } else if (activeTool.value !== "edit") {
    const shape =
      activeTool.value === "arrow"
        ? createArrow(from, current)
        : createBoxArea(activeTool.value, from, current, squareAspect(event));
    drawing.value = shape ? withShape(shape, before) : before;
  }
}

function onPointerUp() {
  if (!drag) return;
  const { before, target } = drag;
  drag = null;
  if (!target && drawing.value !== before) finishDrawing();
}

function onPointerCancel() {
  if (!drag) return;
  drawing.value = drag.before;
  selected.value = null;
  drag = null;
}

function removeSelectedPoint() {
  if (!selectedPoint.value) return;
  const { layer, index } = selectedPoint.value;
  const shape = drawing.value[layer];
  if (!shape) return;
  drawing.value = { ...drawing.value, [layer]: removePolygonPoint(shape, index) };
  selected.value = { layer, part: "body" };
}

function removeShape(id: string) {
  drawing.value = { ...drawing.value, [id]: null };
  selectLayer(id);
}

const NUDGES: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function onKeyDown(event: KeyboardEvent) {
  if (!interactive.value || drag) return;
  if (polygonDraft.value.length) {
    if (event.key === "Enter") closePolygon();
    else if (event.key === "Escape") polygonDraft.value = [];
    else if (event.key === "Backspace") polygonDraft.value = polygonDraft.value.slice(0, -1);
    else return;
    event.preventDefault();
    // Keep Escape from also closing the modal.
    event.stopPropagation();
    return;
  }

  if (activeTool.value !== "edit" || !selected.value) return;
  const nudge = NUDGES[event.key];
  if (nudge) {
    const frame = displayedFrame();
    const step = event.shiftKey ? 10 : 1;
    drawing.value = moveFrameTarget(
      drawing.value,
      selected.value,
      (nudge[0] * step) / frame.width,
      (nudge[1] * step) / frame.height,
    );
    event.preventDefault();
  } else if (event.key === "[" || event.key === "]") {
    const { layer } = selected.value;
    const shape = drawing.value[layer];
    if (!shape) return;
    const radians = ((event.key === "]" ? 1 : -1) * Math.PI) / 180;
    drawing.value = { ...drawing.value, [layer]: rotateFrameShape(shape, radians, frameAspect()) };
    event.preventDefault();
  } else if (event.key === "Delete" || event.key === "Backspace") {
    if (selected.value.part === "vertex") removeSelectedPoint();
    else removeShape(selected.value.layer);
    event.preventDefault();
  }
}

function resetTool() {
  drag = null;
  const missing = props.layers.find((layer) => !drawing.value[layer.id]);
  selectLayer((missing ?? props.layers[0]).id);
}

resetTool();

watch(drawing, (next) => (model.value = next), { flush: "sync" });
watch(model, (next) => {
  // A parent using a deep ref hands our own update back as a proxy.
  if (toRaw(next) === toRaw(drawing.value)) return;
  drawing.value = next;
  resetTool();
});
watch(
  () => props.layers.map((layer) => layer.id),
  (ids, previous) => {
    if (ids.join() === previous.join()) return;
    if (previous.some((id) => !ids.includes(id))) {
      drawing.value = Object.fromEntries(
        Object.entries(drawing.value).filter(([id]) => ids.includes(id)),
      );
      resetTool();
    }
    const added = ids.find((id) => !previous.includes(id));
    if (added) selectLayer(added);
  },
);
watch(
  activeLayerId,
  () => {
    layerListRef.value
      ?.querySelector("[data-active=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
  { flush: "post" },
);
watch(polygonDraft, (points) => (drafting.value = points.length > 0), {
  flush: "sync",
  immediate: true,
});
watch(
  [
    canvasRef,
    drawing,
    polygonDraft,
    pointer,
    selected,
    activeTool,
    activeLayerId,
    interactive,
    () => props.showShapes,
    () => props.aspectRatio,
    () => props.layers,
  ],
  drawCanvas,
  { flush: "post" },
);
useResizeObserver(canvasRef, drawCanvas);
</script>

<template>
  <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
    <div class="min-w-0 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Drawing tools"
            class="flex rounded-lg border border-default bg-muted/30 p-0.5"
          >
            <UButton
              v-for="tool in tools"
              :key="tool.value"
              :icon="tool.icon"
              :label="tool.label"
              :color="activeTool === tool.value ? 'primary' : 'neutral'"
              :variant="activeTool === tool.value ? 'subtle' : 'ghost'"
              :aria-label="tool.label"
              :aria-pressed="activeTool === tool.value"
              :ui="{ label: 'hidden sm:inline' }"
              size="sm"
              :disabled="!interactive || tool.disabled"
              @click="selectTool(tool.value)"
            />
          </div>
          <UButton
            v-if="selectedPoint"
            icon="i-lucide-circle-minus"
            label="Remove Point"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="removeSelectedPoint"
          />
        </div>

        <div v-if="$slots.actions" class="flex items-center gap-1">
          <slot name="actions" />
        </div>
      </div>

      <slot name="notice" />

      <div
        class="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-default bg-muted/30"
      >
        <div
          v-if="aspectRatio"
          class="relative max-h-full max-w-full"
          :class="aspectRatio >= 16 / 9 ? 'w-full' : 'h-full'"
          :style="{ aspectRatio }"
        >
          <div class="absolute *:size-full" :style="{ inset: FRAME_INSET }">
            <slot />
          </div>
          <canvas
            ref="canvasRef"
            tabindex="0"
            aria-label="Frame shape editor"
            class="absolute inset-0 size-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-primary"
            :style="{ cursor: canvasCursor }"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerCancel"
            @keydown="onKeyDown"
          />
        </div>
        <slot v-else name="placeholder" />
      </div>

      <p class="min-h-8 text-xs text-muted">
        <span class="font-medium text-highlighted">{{ activeLayer.label }}:</span>
        {{ toolHint }}
      </p>
    </div>

    <!-- On wide screens the list scrolls beside the picture instead of stretching it. -->
    <div class="relative">
      <div
        class="flex max-h-72 flex-col rounded-lg border border-default lg:absolute lg:inset-0 lg:max-h-none"
      >
        <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-2.5">
          <h3 class="text-sm font-medium text-highlighted">{{ layersLabel }}</h3>
          <span class="text-xs tabular-nums text-muted">
            {{ drawnCount }} of {{ layers.length }} drawn
          </span>
        </div>

        <ul ref="layerListRef" class="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
          <li
            v-for="layer in layers"
            :key="layer.id"
            :data-active="layer.id === activeLayerId"
            class="flex min-h-10 items-center gap-1 rounded-md pr-1"
            :class="layer.id === activeLayerId ? 'bg-elevated' : 'hover:bg-elevated/50'"
          >
            <button
              type="button"
              class="flex min-w-0 items-center gap-2.5 rounded-md py-2 pl-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed"
              :class="layer.id === activeLayerId && $slots['layer-name'] ? '' : 'flex-1'"
              :disabled="!interactive"
              :aria-label="`Select ${layer.label}`"
              :aria-pressed="layer.id === activeLayerId"
              @click="selectLayer(layer.id)"
            >
              <UIcon
                :name="layer.icon"
                class="size-4 shrink-0"
                :class="drawing[layer.id] ? '' : 'opacity-50'"
                :style="{ color: layer.style.color }"
              />
              <span
                v-if="layer.id !== activeLayerId || !$slots['layer-name']"
                class="min-w-0 flex-1 truncate"
                :class="layer.id === activeLayerId ? 'font-medium text-highlighted' : ''"
              >
                {{ layer.label }}
              </span>
            </button>
            <div
              v-if="layer.id === activeLayerId && $slots['layer-name']"
              class="min-w-0 flex-1 pl-1"
            >
              <slot name="layer-name" :layer="layer" :disabled="!interactive" />
            </div>
            <span
              v-if="!drawing[layer.id] && !(layer.id === activeLayerId && $slots['layer-name'])"
              class="shrink-0 text-xs text-warning"
              >Not drawn</span
            >
            <slot name="layer-action" :layer="layer" :disabled="!interactive">
              <UButton
                v-if="drawing[layer.id]"
                icon="i-lucide-trash-2"
                :aria-label="`Remove ${layer.label} shape`"
                color="neutral"
                variant="ghost"
                size="xs"
                square
                :disabled="!interactive"
                @click="removeShape(layer.id)"
              />
            </slot>
          </li>
        </ul>

        <div v-if="$slots['layers-footer']" class="border-t border-default p-2">
          <slot name="layers-footer" :disabled="!interactive" />
        </div>
      </div>
    </div>
  </div>
</template>
