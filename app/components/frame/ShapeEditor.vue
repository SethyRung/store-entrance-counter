<script setup lang="ts">
import type { FramePoint, FrameShape, FrameShapeType } from "#shared/types/frame-shape";

const props = withDefaults(
  defineProps<{
    layers: readonly [FrameShapeLayer, ...FrameShapeLayer[]];
    /** Width / height of the slotted image or video. Null shows the placeholder slot. */
    aspectRatio: number | null;
    disabled?: boolean;
    showShapes?: boolean;
  }>(),
  { showShapes: true },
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
// The canvas also covers the margin around the picture, so shapes can reach past its edges.
const STAGE_SCALE = 1 + 2 * FRAME_MARGIN;
const FRAME_INSET = `${(FRAME_MARGIN / STAGE_SCALE) * 100}%`;

const canvasRef = useTemplateRef<HTMLCanvasElement>("canvasRef");

// A parent-bound model updates only after the parent renders, so handlers use a local copy.
const drawing = shallowRef<FrameDrawing>(model.value);
const activeTool = ref<Tool>("edit");
const activeLayerId = ref(props.layers[0].id);
const polygonDraft = shallowRef<FramePoint[]>([]);
const pointer = shallowRef<FramePoint | null>(null);
const selected = shallowRef<FrameEditTarget | null>(null);
const hovered = shallowRef<FrameEditTarget | null>(null);

let drag: Drag | null = null;

const interactive = computed(() => !props.disabled && props.aspectRatio !== null);
const isEmpty = computed(() => props.layers.every((layer) => !drawing.value[layer.id]));
const activeLayer = computed(() => layerById(activeLayerId.value));
const availableShapes = computed(() =>
  SHAPES.filter(({ value }) => props.layers.some((layer) => layer.shapes.includes(value))),
);

const toolHint = computed(() => {
  const { target, arrowHint } = activeLayer.value;
  switch (activeTool.value) {
    case "edit":
      return "Drag a shape to move it or a handle to reshape it. Arrow keys nudge the selection; Delete removes it.";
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

const selectedLayer = computed(() =>
  activeTool.value === "edit" ? (selected.value?.layer ?? null) : null,
);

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
  if (target.part !== "resize") return "pointer";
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

function drawEditHandles(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const unit = displayScale();
  for (const { x, y, target } of frameShapeHandles(drawing.value)) {
    const color = layerById(target.layer).style.color;
    const isSelected = isSameTarget(target, selected.value);
    const radius = (target.part === "midpoint" ? 3 : 5) * unit;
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
  const canvas = canvasRef.value;
  return event.shiftKey && canvas ? canvas.width / canvas.height : undefined;
}

function isNear(a: FramePoint, b: FramePoint) {
  const frame = displayedFrame();
  return Math.hypot((a.x - b.x) * frame.width, (a.y - b.y) * frame.height) <= HANDLE_HIT_RADIUS;
}

function selectTool(tool: Tool) {
  activeTool.value = tool;
  polygonDraft.value = [];
  selected.value = null;
  hovered.value = null;
}

function selectLayer(id: string) {
  activeLayerId.value = id;
  const { shapes } = activeLayer.value;
  const tool = activeTool.value;
  selectTool(tool !== "edit" && shapes.includes(tool) ? tool : shapes[0]);
}

function withShape(shape: FrameShape | null, base = drawing.value): FrameDrawing {
  return { ...base, [activeLayerId.value]: shape };
}

function finishDrawing() {
  const missing = props.layers.find((layer) => !drawing.value[layer.id]);
  if (missing) {
    activeTool.value = "edit";
    selectLayer(missing.id);
  } else {
    selectTool("edit");
    selected.value = { layer: activeLayerId.value, part: "body" };
  }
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
    target = hitTestFrameShapes(coords, drawing.value, displayedFrame(), HANDLE_HIT_RADIUS);
    if (target?.part === "midpoint") {
      const { layer, index } = target;
      const shape = drawing.value[layer];
      if (shape) drawing.value = { ...drawing.value, [layer]: insertPolygonPoint(shape, index) };
      target = { layer, part: "vertex", index: index + 1 };
    }
    selected.value = target;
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
      );
    }
    return;
  }

  const { from, before, origin, target } = drag;
  if (target) {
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

function removeSelectedShape() {
  if (!selectedLayer.value) return;
  drawing.value = { ...drawing.value, [selectedLayer.value]: null };
  selected.value = null;
  hovered.value = null;
  if (isEmpty.value) selectLayer(activeLayerId.value);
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
  } else if (event.key === "Delete" || event.key === "Backspace") {
    if (selected.value.part === "vertex") removeSelectedPoint();
    else removeSelectedShape();
    event.preventDefault();
  }
}

function clearShapes() {
  drawing.value = Object.fromEntries(props.layers.map((layer) => [layer.id, null]));
  resetTool();
}

function resetTool() {
  drag = null;
  activeLayerId.value = props.layers[0].id;
  selectTool("edit");
  if (isEmpty.value) selectLayer(activeLayerId.value);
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
    if (added) {
      activeTool.value = "edit";
      selectLayer(added);
    }
  },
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
  <div class="space-y-4">
    <div class="flex justify-between items-center">
      <div v-if="layers.length > 1" class="flex flex-wrap items-center gap-2">
        <span class="text-xs text-muted">Draw for</span>
        <UButton
          v-for="layer in layers"
          :key="layer.id"
          :icon="layer.icon"
          :label="layer.label"
          :color="activeLayerId === layer.id ? 'primary' : 'neutral'"
          :variant="activeLayerId === layer.id ? 'subtle' : 'outline'"
          :aria-pressed="activeLayerId === layer.id"
          size="xs"
          :disabled="!interactive"
          @click="selectLayer(layer.id)"
        />
      </div>

      <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UTheme
        :props="{
          button: { size: 'sm', variant: 'outline', color: 'neutral' },
        }"
      >
        <UButton
          icon="i-lucide-mouse-pointer-2"
          label="Edit"
          :color="activeTool === 'edit' ? 'primary' : 'neutral'"
          :variant="activeTool === 'edit' ? 'solid' : 'outline'"
          :disabled="!interactive || isEmpty"
          @click="selectTool('edit')"
        />
        <UButton
          v-if="selectedPoint !== null"
          icon="i-lucide-circle-minus"
          label="Remove Point"
          @click="removeSelectedPoint"
        />
        <UButton
          v-if="selectedLayer"
          icon="i-lucide-trash-2"
          label="Remove Shape"
          color="error"
          @click="removeSelectedShape"
        />
        <UButton
          icon="i-lucide-eraser"
          label="Clear"
          :disabled="!interactive || (isEmpty && !polygonDraft.length)"
          @click="clearShapes"
        />

        <UButton
          v-for="shape in availableShapes"
          :key="shape.value"
          :icon="shape.icon"
          :label="shape.label"
          :color="activeTool === shape.value ? 'primary' : 'neutral'"
          :variant="activeTool === shape.value ? 'solid' : 'outline'"
          :disabled="!interactive || !activeLayer.shapes.includes(shape.value)"
          @click="selectTool(shape.value)"
        />
      </UTheme>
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

    <div class="flex flex-wrap items-center gap-3">
      <UBadge
        v-for="layer in layers"
        :key="layer.id"
        :color="drawing[layer.id] ? 'success' : 'neutral'"
        variant="subtle"
        :label="`${layer.label} ${drawing[layer.id] ? 'set' : 'missing'}`"
      />
    </div>
    <p class="min-h-12 text-xs text-muted sm:min-h-4">{{ toolHint }}</p>
  </div>
</template>
