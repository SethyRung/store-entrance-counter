<script setup lang="ts">
import type { CrossingEvent } from "~~/shared/types/counter";
import { getOutsideSide } from "~~/shared/utils/entrance-geometry";

const props = defineProps<{
  containerWidth: number;
  containerHeight: number;
  mediaWidth: number;
  mediaHeight: number;
  lastEvent: CrossingEvent | null;
  lastMotionScore: number;
}>();

const counter = useEntranceCounter();
const overlayRef = ref<SVGSVGElement | null>(null);
const isDraggingLine = ref(false);

const outsideSideLabel = computed(() =>
  getOutsideSide(counter.entranceConfig.value.insideSide).toUpperCase(),
);

const mediaBoxStyle = computed(() => {
  const cw = props.containerWidth;
  const ch = props.containerHeight;
  const mw = props.mediaWidth;
  const mh = props.mediaHeight;
  if (!cw || !ch || !mw || !mh) {
    return { left: "0px", top: "0px", width: "100%", height: "100%" };
  }
  const containerRatio = cw / ch;
  const mediaRatio = mw / mh;
  if (mediaRatio > containerRatio) {
    const h = cw / mediaRatio;
    return { left: "0px", top: `${(ch - h) / 2}px`, width: `${cw}px`, height: `${h}px` };
  }
  const w = ch * mediaRatio;
  return { left: `${(cw - w) / 2}px`, top: "0px", width: `${w}px`, height: `${ch}px` };
});

const updateLineFromPointer = (clientX: number, clientY: number) => {
  const svg = overlayRef.value;
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const raw =
    counter.entranceConfig.value.orientation === "horizontal"
      ? (clientY - rect.top) / rect.height
      : (clientX - rect.left) / rect.width;

  const clamped = Math.max(0.1, Math.min(0.9, Number(raw.toFixed(3))));
  counter.entranceConfig.value = {
    ...counter.entranceConfig.value,
    position: clamped,
  };
};

const onLinePointerDown = (e: PointerEvent) => {
  isDraggingLine.value = true;
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  updateLineFromPointer(e.clientX, e.clientY);
};

const onLinePointerMove = (e: PointerEvent) => {
  if (!isDraggingLine.value) return;
  updateLineFromPointer(e.clientX, e.clientY);
};

const onLinePointerUp = () => {
  isDraggingLine.value = false;
};

const lineCoords = computed(() => {
  const cfg = counter.entranceConfig.value;
  if (cfg.orientation === "horizontal") {
    return {
      x1: `${cfg.spanStart * 100}%`,
      y1: `${cfg.position * 100}%`,
      x2: `${cfg.spanEnd * 100}%`,
      y2: `${cfg.position * 100}%`,
      handleX: `${((cfg.spanStart + cfg.spanEnd) / 2) * 100}%`,
      handleY: `${cfg.position * 100}%`,
    };
  }
  return {
    x1: `${cfg.position * 100}%`,
    y1: `${cfg.spanStart * 100}%`,
    x2: `${cfg.position * 100}%`,
    y2: `${cfg.spanEnd * 100}%`,
    handleX: `${cfg.position * 100}%`,
    handleY: `${((cfg.spanStart + cfg.spanEnd) / 2) * 100}%`,
  };
});

const insideBoxStyle = computed(() => {
  const cfg = counter.entranceConfig.value;
  const pct = `${cfg.position * 100}%`;
  if (cfg.orientation === "horizontal") {
    return cfg.insideSide === "top"
      ? { top: "0", left: "0", right: "0", height: pct }
      : { bottom: "0", left: "0", right: "0", height: `${(1 - cfg.position) * 100}%` };
  }
  return cfg.insideSide === "left"
    ? { top: "0", bottom: "0", left: "0", width: pct }
    : { top: "0", bottom: "0", right: "0", width: `${(1 - cfg.position) * 100}%` };
});
</script>

<template>
  <div class="pointer-events-none absolute inset-0">
    <div class="absolute" :style="mediaBoxStyle">
      <div class="absolute bg-primary/10 transition-all duration-75" :style="insideBoxStyle" />

      <svg ref="overlayRef" class="h-full w-full">
        <line
          :x1="lineCoords.x1"
          :y1="lineCoords.y1"
          :x2="lineCoords.x2"
          :y2="lineCoords.y2"
          stroke="var(--ui-primary)"
          stroke-width="3"
          stroke-dasharray="8 6"
        />
        <circle
          :cx="lineCoords.handleX"
          :cy="lineCoords.handleY"
          r="9"
          fill="var(--ui-primary)"
          class="pointer-events-auto cursor-grab active:cursor-grabbing"
          @pointerdown="onLinePointerDown"
          @pointermove="onLinePointerMove"
          @pointerup="onLinePointerUp"
        />
      </svg>
    </div>

    <div class="absolute top-3 right-3 flex items-center gap-2">
      <UBadge
        color="neutral"
        variant="solid"
        size="sm"
        :label="`Motion ${(props.lastMotionScore * 100).toFixed(1)}%`"
      />
      <UBadge
        v-if="props.lastEvent"
        :color="props.lastEvent.entries > 0 ? 'success' : 'neutral'"
        variant="solid"
        size="sm"
        :label="`Last: +${props.lastEvent.entries} / -${props.lastEvent.exits}`"
      />
    </div>

    <div class="absolute bottom-3 left-3 flex items-center gap-2">
      <UBadge
        color="primary"
        variant="solid"
        size="xs"
        :label="`INSIDE: ${counter.entranceConfig.value.insideSide.toUpperCase()}`"
      />
      <UBadge color="neutral" variant="solid" size="xs" :label="`OUTSIDE: ${outsideSideLabel}`" />
      <span class="rounded bg-default/75 px-2 py-0.5 text-[11px] text-default backdrop-blur-xs">
        Drag line handle to position doorway
      </span>
    </div>
  </div>
</template>
