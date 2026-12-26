<script setup lang="ts">
import type { FramePoint } from "#shared/types/frame-shape";
import type { TableZoneStatus } from "#shared/types/tables";

const props = defineProps<{
  zones: readonly TableZoneStatus[];
  aspectRatio: number;
}>();

const WIDTH = 1600;
const height = computed(() => Math.round(WIDTH / props.aspectRatio));

// shortcut: positions are per browser; move them into TableZone if screens must share them.
const labelPositions = useLocalStorage<Record<string, FramePoint>>(
  "table-label-positions",
  {},
  { initOnMounted: true },
);

const outlines = computed(() =>
  props.zones.map((zone) => {
    const box = clipBoxToFrame(zone.area.box);
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const moved = labelPositions.value[zone.id];
    const position = moved ?? { x: center.x, y: clampLabelY(box.y) };
    return {
      zone,
      tone: tableZoneTone(zone),
      ...computeAreaLayout(zone.area, WIDTH, height.value),
      position,
      leader: moved && {
        x1: center.x * WIDTH,
        y1: center.y * height.value,
        x2: moved.x * WIDTH,
        y2: moved.y * height.value,
      },
      label: {
        left: `${position.x * 100}%`,
        top: `${position.y * 100}%`,
        // Shifting by the same share as the position keeps the label inside the picture.
        translate: `-${position.x * 100}% -50%`,
      },
    };
  }),
);

let drag: { zoneId: string; from: FramePoint; clientX: number; clientY: number } | null = null;

function moveLabel(event: Event, zoneId: string, from: FramePoint, dx: number, dy: number) {
  const label = event.currentTarget as HTMLElement;
  labelPositions.value[zoneId] = moveTableLabel(
    from,
    dx,
    dy,
    label.parentElement!.getBoundingClientRect(),
    label.offsetWidth,
  );
}

function onPointerDown(event: PointerEvent, zoneId: string, from: FramePoint) {
  if (!event.isPrimary || event.button !== 0) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag = { zoneId, from, clientX: event.clientX, clientY: event.clientY };
}

function onPointerMove(event: PointerEvent) {
  if (!drag || !event.isPrimary) return;
  const dx = event.clientX - drag.clientX;
  const dy = event.clientY - drag.clientY;
  if (dx || dy) moveLabel(event, drag.zoneId, drag.from, dx, dy);
}

function resetLabel(zoneId: string) {
  delete labelPositions.value[zoneId];
}

const SHAPE_CLASSES: Record<TableTone, string> = {
  dirty: "fill-orange-400/10 stroke-orange-400",
  occupied: "fill-blue-400/10 stroke-blue-400",
  queue: "fill-lime-400/10 stroke-lime-400",
  clean: "fill-transparent stroke-zinc-200",
  unknown: "fill-transparent stroke-zinc-400 [stroke-dasharray:8_6]",
};

const LABEL_CLASSES: Record<TableTone, string> = {
  dirty: "bg-orange-400",
  occupied: "bg-blue-400",
  queue: "bg-lime-400",
  clean: "bg-zinc-200",
  unknown: "bg-zinc-400",
};
</script>

<template>
  <div class="pointer-events-none absolute inset-0">
    <svg
      :viewBox="`0 0 ${WIDTH} ${height}`"
      preserveAspectRatio="none"
      class="absolute inset-0 size-full stroke-[2.5]"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <g
        v-for="{ zone, tone, shape, box, leader } in outlines"
        :key="zone.id"
        :class="SHAPE_CLASSES[tone]"
        class="*:[vector-effect:non-scaling-stroke]"
      >
        <line v-if="leader" v-bind="leader" />
        <ellipse
          v-if="shape.type === 'ellipse'"
          :cx="shape.cx"
          :cy="shape.cy"
          :rx="shape.rx"
          :ry="shape.ry"
          :transform="`rotate(${shape.angle} ${shape.cx} ${shape.cy})`"
        />
        <polygon
          v-else-if="shape.type === 'polygon'"
          :points="shape.points.map((point) => point.join()).join(' ')"
        />
        <rect v-else :x="box.x" :y="box.y" :width="box.width" :height="box.height" />
      </g>
    </svg>
    <button
      v-for="{ zone, tone, label, position } in outlines"
      :key="zone.id"
      type="button"
      title="Drag or use arrow keys to move. Double-click or press Delete to reset."
      class="pointer-events-auto absolute cursor-grab touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing whitespace-nowrap rounded px-1.5 py-0.5 text-[0.65rem] font-semibold text-zinc-950 sm:text-xs"
      :class="LABEL_CLASSES[tone]"
      :style="label"
      @pointerdown="onPointerDown($event, zone.id, position)"
      @pointermove="onPointerMove"
      @lostpointercapture="drag = null"
      @dblclick="resetLabel(zone.id)"
      @keydown.left.prevent="moveLabel($event, zone.id, position, -5, 0)"
      @keydown.right.prevent="moveLabel($event, zone.id, position, 5, 0)"
      @keydown.up.prevent="moveLabel($event, zone.id, position, 0, -5)"
      @keydown.down.prevent="moveLabel($event, zone.id, position, 0, 5)"
      @keydown.delete.prevent="resetLabel(zone.id)"
    >
      {{ zone.name }} · {{ tableZoneText(zone) }}
    </button>
  </div>
</template>
