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
      cap1x1: `${cfg.spanStart * 100}%`,
      cap1y1: `${cfg.position * 100 - 1.4}%`,
      cap1x2: `${cfg.spanStart * 100}%`,
      cap1y2: `${cfg.position * 100 + 1.4}%`,
      cap2x1: `${cfg.spanEnd * 100}%`,
      cap2y1: `${cfg.position * 100 - 1.4}%`,
      cap2x2: `${cfg.spanEnd * 100}%`,
      cap2y2: `${cfg.position * 100 + 1.4}%`,
    };
  }
  return {
    x1: `${cfg.position * 100}%`,
    y1: `${cfg.spanStart * 100}%`,
    x2: `${cfg.position * 100}%`,
    y2: `${cfg.spanEnd * 100}%`,
    handleX: `${cfg.position * 100}%`,
    handleY: `${((cfg.spanStart + cfg.spanEnd) / 2) * 100}%`,
    cap1x1: `${cfg.position * 100 - 0.9}%`,
    cap1y1: `${cfg.spanStart * 100}%`,
    cap1x2: `${cfg.position * 100 + 0.9}%`,
    cap1y2: `${cfg.spanStart * 100}%`,
    cap2x1: `${cfg.position * 100 - 0.9}%`,
    cap2y1: `${cfg.spanEnd * 100}%`,
    cap2x2: `${cfg.position * 100 + 0.9}%`,
    cap2y2: `${cfg.spanEnd * 100}%`,
  };
});

const insideGradientStyle = computed(() => {
  const cfg = counter.entranceConfig.value;
  const pct = `${cfg.position * 100}%`;
  const fadeTop = "linear-gradient(to top, rgba(16, 185, 129, 0.14), rgba(16, 185, 129, 0))";
  const fadeBottom = "linear-gradient(to bottom, rgba(16, 185, 129, 0.14), rgba(16, 185, 129, 0))";
  const fadeLeft = "linear-gradient(to left, rgba(16, 185, 129, 0.14), rgba(16, 185, 129, 0))";
  const fadeRight = "linear-gradient(to right, rgba(16, 185, 129, 0.14), rgba(16, 185, 129, 0))";

  if (cfg.orientation === "horizontal") {
    return cfg.insideSide === "top"
      ? { top: "0", left: "0", right: "0", height: pct, backgroundImage: fadeTop }
      : {
          bottom: "0",
          left: "0",
          right: "0",
          height: `${(1 - cfg.position) * 100}%`,
          backgroundImage: fadeBottom,
        };
  }
  return cfg.insideSide === "left"
    ? { top: "0", bottom: "0", left: "0", width: pct, backgroundImage: fadeLeft }
    : {
        top: "0",
        bottom: "0",
        right: "0",
        width: `${(1 - cfg.position) * 100}%`,
        backgroundImage: fadeRight,
      };
});

const arrowDirectionIcon = computed(() => {
  switch (counter.entranceConfig.value.insideSide) {
    case "top":
      return "i-lucide-arrow-up";
    case "bottom":
      return "i-lucide-arrow-down";
    case "left":
      return "i-lucide-arrow-left";
    case "right":
      return "i-lucide-arrow-right";
  }
});
</script>

<template>
  <div class="pointer-events-none absolute inset-0">
    <div class="absolute" :style="mediaBoxStyle">
      <div class="absolute transition-all duration-75" :style="insideGradientStyle" />

      <svg ref="overlayRef" class="h-full w-full">
        <line
          :x1="lineCoords.x1"
          :y1="lineCoords.y1"
          :x2="lineCoords.x2"
          :y2="lineCoords.y2"
          stroke="rgba(16, 185, 129, 0.28)"
          stroke-width="7"
          stroke-linecap="round"
        />
        <line
          :x1="lineCoords.x1"
          :y1="lineCoords.y1"
          :x2="lineCoords.x2"
          :y2="lineCoords.y2"
          stroke="var(--ui-primary)"
          stroke-width="2.5"
          stroke-dasharray="7 5"
          stroke-linecap="round"
        />
        <line
          :x1="lineCoords.cap1x1"
          :y1="lineCoords.cap1y1"
          :x2="lineCoords.cap1x2"
          :y2="lineCoords.cap1y2"
          stroke="var(--ui-primary)"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <line
          :x1="lineCoords.cap2x1"
          :y1="lineCoords.cap2y1"
          :x2="lineCoords.cap2x2"
          :y2="lineCoords.cap2y2"
          stroke="var(--ui-primary)"
          stroke-width="2.5"
          stroke-linecap="round"
        />

        <g
          class="pointer-events-auto cursor-grab active:cursor-grabbing"
          @pointerdown="onLinePointerDown"
          @pointermove="onLinePointerMove"
          @pointerup="onLinePointerUp"
        >
          <circle
            :cx="lineCoords.handleX"
            :cy="lineCoords.handleY"
            r="13"
            fill="transparent"
          />
          <circle
            :cx="lineCoords.handleX"
            :cy="lineCoords.handleY"
            r="7.5"
            fill="rgba(9, 9, 11, 0.8)"
            stroke="var(--ui-primary)"
            stroke-width="2"
          />
          <circle
            :cx="lineCoords.handleX"
            :cy="lineCoords.handleY"
            r="2.5"
            fill="var(--ui-primary)"
          />
        </g>
      </svg>
    </div>

    <div class="absolute top-3.5 right-3.5 flex items-center gap-2">
      <div class="flex items-center gap-1.5 rounded-md border border-white/15 bg-black/70 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
        <span
          class="size-1.5 rounded-full"
          :class="props.lastMotionScore >= counter.motionThreshold.value ? 'bg-primary' : 'bg-white/40'"
        />
        <span class="font-mono">Motion {{ (props.lastMotionScore * 100).toFixed(1) }}%</span>
      </div>

      <div
        v-if="props.lastEvent"
        class="flex items-center gap-1.5 rounded-md border border-white/15 bg-black/70 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm"
      >
        <span class="text-white/60">Last</span>
        <span class="font-mono text-success">+{{ props.lastEvent.entries }}</span>
        <span class="text-white/40">/</span>
        <span class="font-mono text-warning">-{{ props.lastEvent.exits }}</span>
      </div>
    </div>

    <div class="absolute bottom-3 left-3.5 flex flex-wrap items-center gap-1.5">
      <div class="flex items-center gap-1 rounded-md border border-primary/50 bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-primary backdrop-blur-sm">
        <UIcon :name="arrowDirectionIcon" class="size-3" />
        <span>INSIDE: {{ counter.entranceConfig.value.insideSide.toUpperCase() }}</span>
      </div>

      <div class="rounded-md border border-white/15 bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white/80 backdrop-blur-sm">
        OUTSIDE: {{ outsideSideLabel }}
      </div>

      <div class="flex items-center gap-1 rounded-md border border-white/10 bg-black/65 px-2 py-0.5 text-[11px] text-white/70 backdrop-blur-sm">
        <UIcon name="i-lucide-move" class="size-3" />
        <span>Drag handle to adjust line</span>
      </div>
    </div>
  </div>
</template>
