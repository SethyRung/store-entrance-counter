<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus | null;
}>();

const latest = computed(() => props.status?.latest ?? null);
const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 15_000) });

const confidenceBars = computed(() => {
  if (!latest.value) return [];
  return [
    { label: "Count confidence", value: latest.value.countConfidence },
    { label: "Range confidence", value: latest.value.rangeConfidence },
    { label: "Limit confidence", value: latest.value.overLimitConfidence },
  ];
});

const activeCameraLabel = computed(() => {
  const id = props.status?.cameraId;
  if (!id) return "None";
  return props.status?.cameras.find((cam) => cam.id === id)?.label ?? id;
});

const rows = computed(() => [
  {
    label: "Count mode",
    value: props.status?.countMode ?? "—",
  },
  {
    label: "Counter status",
    value: props.status ? (props.status.countConfigured ? "Ready" : "Missing API key") : "—",
  },
  {
    label: "Active camera",
    value: activeCameraLabel.value,
  },
  {
    label: "Over limit (>100)",
    value: latest.value ? (latest.value.overLimit ? "Yes" : "No") : "—",
  },
  {
    label: "Last sample",
    value: latest.value
      ? formatRelativeTime(latest.value.capturedAt, now.value.getTime())
      : "No sample yet",
    title: latest.value ? formatDateTime(latest.value.capturedAt) : undefined,
  },
]);
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Frame Telemetry</h2>
          <p class="text-xs text-muted">Latest sampled frame metrics</p>
        </div>
        <UBadge
          v-if="status"
          :color="status.countMode === 'live' ? 'primary' : 'neutral'"
          variant="subtle"
          :label="status.countMode === 'live' ? 'Live Gemini' : 'Mock Mode'"
        />
      </div>
    </template>

    <div class="space-y-4">
      <dl class="divide-y divide-default text-sm">
        <div
          v-for="row in rows"
          :key="row.label"
          class="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
        >
          <dt class="text-muted">{{ row.label }}</dt>
          <dd class="truncate font-medium text-highlighted" :title="row.title">
            {{ row.value }}
          </dd>
        </div>
      </dl>

      <div v-if="latest" class="space-y-3 border-t border-default pt-4">
        <div v-for="bar in confidenceBars" :key="bar.label" class="space-y-1.5">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted">{{ bar.label }}</span>
            <span class="font-medium tabular-nums text-highlighted">
              {{ bar.value === null ? "—" : formatPercent(bar.value) }}
            </span>
          </div>
          <UProgress
            :model-value="bar.value === null ? 0 : Math.round(bar.value * 100)"
            :color="bar.value !== null && bar.value >= 0.7 ? 'primary' : 'neutral'"
            size="sm"
          />
        </div>
      </div>
    </div>
  </UCard>
</template>
