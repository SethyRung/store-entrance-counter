<script setup lang="ts">
import type { CrossingEvent } from "~~/shared/types/counter";
import { formatTimestamp } from "~~/shared/utils/export";

const props = defineProps<{
  events: CrossingEvent[];
}>();

const ordered = computed(() => [...props.events].reverse().slice(-20));

const maxVolume = computed(() => {
  let max = 4;
  for (const e of ordered.value) {
    max = Math.max(max, e.entries, e.exits, e.occupancyAfter);
  }
  return max;
});

const chartWidth = 460;
const chartHeight = 190;
const padLeft = 28;
const padRight = 12;
const padTop = 16;
const padBottom = 26;

const innerWidth = chartWidth - padLeft - padRight;
const innerHeight = chartHeight - padTop - padBottom;

const barSlots = computed(() => {
  const list = ordered.value;
  if (list.length === 0) return [];
  const step = innerWidth / list.length;
  const barW = Math.max(4, Math.min(14, step * 0.32));

  return list.map((e, idx) => {
    const cx = padLeft + step * idx + step / 2;
    const entryH = (e.entries / maxVolume.value) * innerHeight;
    const exitH = (e.exits / maxVolume.value) * innerHeight;
    const occY = padTop + innerHeight - (e.occupancyAfter / maxVolume.value) * innerHeight;

    return {
      id: e.id,
      label: formatTimestamp(e.windowEndSec),
      cx,
      entryX: cx - barW - 1,
      entryY: padTop + innerHeight - entryH,
      entryH,
      exitX: cx + 1,
      exitY: padTop + innerHeight - exitH,
      exitH,
      barW,
      occY,
    };
  });
});

const occupancyPath = computed(() => {
  if (barSlots.value.length === 0) return "";
  return barSlots.value
    .map((s, idx) => `${idx === 0 ? "M" : "L"} ${s.cx.toFixed(1)} ${s.occY.toFixed(1)}`)
    .join(" ");
});
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between text-xs text-muted">
      <div class="flex items-center gap-3">
        <span class="flex items-center gap-1.5">
          <span class="inline-block size-2.5 rounded-xs bg-success" />
          Entries
        </span>
        <span class="flex items-center gap-1.5">
          <span class="inline-block size-2.5 rounded-xs bg-warning" />
          Exits
        </span>
        <span class="flex items-center gap-1.5">
          <span class="inline-block h-0.5 w-3 bg-secondary" />
          Occupancy
        </span>
      </div>
      <span>Last {{ ordered.length }} windows</span>
    </div>

    <div
      v-if="ordered.length === 0"
      class="flex h-48 items-center justify-center rounded-lg border border-dashed border-default text-xs text-muted"
    >
      Play or load a CCTV clip to plot traffic over time.
    </div>

    <svg v-else :viewBox="`0 0 ${chartWidth} ${chartHeight}`" class="w-full overflow-visible">
      <line
        :x1="padLeft"
        :y1="padTop + innerHeight"
        :x2="chartWidth - padRight"
        :y2="padTop + innerHeight"
        stroke="var(--ui-border)"
        stroke-width="1"
      />
      <text :x="4" :y="padTop + 6" fill="var(--ui-text-muted)" font-size="10">
        {{ maxVolume }}
      </text>
      <text :x="4" :y="padTop + innerHeight" fill="var(--ui-text-muted)" font-size="10">0</text>

      <g v-for="slot in barSlots" :key="slot.id">
        <rect
          v-if="slot.entryH > 0"
          :x="slot.entryX"
          :y="slot.entryY"
          :width="slot.barW"
          :height="slot.entryH"
          rx="2"
          fill="var(--ui-success)"
        />
        <rect
          v-if="slot.exitH > 0"
          :x="slot.exitX"
          :y="slot.exitY"
          :width="slot.barW"
          :height="slot.exitH"
          rx="2"
          fill="var(--ui-warning)"
        />
      </g>

      <path
        v-if="occupancyPath"
        :d="occupancyPath"
        fill="none"
        stroke="var(--ui-secondary)"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle
        v-for="slot in barSlots"
        :key="`dot-${slot.id}`"
        :cx="slot.cx"
        :cy="slot.occY"
        r="2.8"
        fill="var(--ui-secondary)"
      />

      <text
        v-for="(slot, idx) in barSlots"
        v-show="idx === 0 || idx === barSlots.length - 1 || idx % 4 === 0"
        :key="`lbl-${slot.id}`"
        :x="slot.cx"
        :y="chartHeight - 6"
        text-anchor="middle"
        fill="var(--ui-text-muted)"
        font-size="9"
      >
        {{ slot.label }}
      </text>
    </svg>
  </div>
</template>
