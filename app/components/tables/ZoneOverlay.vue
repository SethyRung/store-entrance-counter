<script setup lang="ts">
import type { TableZoneStatus } from "#shared/types/tables";

const props = defineProps<{
  zones: readonly TableZoneStatus[];
  aspectRatio: number;
}>();

const WIDTH = 1600;
const height = computed(() => Math.round(WIDTH / props.aspectRatio));

const outlines = computed(() =>
  props.zones.map((zone) => {
    const box = clipBoxToFrame(zone.area.box);
    const centerX = (box.x + box.width / 2) * 100;
    return {
      zone,
      tone: tableZoneTone(zone),
      ...computeAreaLayout(zone.area, WIDTH, height.value),
      label: {
        left: `${centerX}%`,
        top: `${Math.min(Math.max(box.y, 0.06), 0.94) * 100}%`,
        // Shifting by the same share as the position keeps the label inside the picture.
        translate: `-${centerX}% -50%`,
      },
    };
  }),
);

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
        v-for="{ zone, tone, shape, box } in outlines"
        :key="zone.id"
        :class="SHAPE_CLASSES[tone]"
        class="*:[vector-effect:non-scaling-stroke]"
      >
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
    <span
      v-for="{ zone, tone, label } in outlines"
      :key="zone.id"
      class="absolute whitespace-nowrap rounded px-1.5 py-0.5 text-[0.65rem] font-semibold text-zinc-950 sm:text-xs"
      :class="LABEL_CLASSES[tone]"
      :style="label"
    >
      {{ zone.name }} · {{ tableZoneText(zone) }}
    </span>
  </div>
</template>
