<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus | null;
}>();

const latest = computed(() => props.status?.latestWindow ?? null);
const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 15_000) });

const confidenceBars = computed(() => {
  if (!latest.value || latest.value.status !== "scored") return [];
  return [
    { label: "Has entry", value: latest.value.hasEntryConfidence },
    { label: "Walk-in count", value: latest.value.entryCountConfidence },
    { label: "Walk-out count", value: latest.value.exitCountConfidence },
    {
      label: `Walk-ins over limit (>${MAX_ENTRANCE_WINDOW_COUNT})`,
      value: latest.value.overLimitConfidence,
    },
  ];
});

const windowSummary = computed(() => {
  const win = latest.value;
  if (!win) return "No window yet";
  return win.status === "scored" ? formatWindowTraffic(win) : win.status;
});

const reviewNotice = computed(() => {
  const window = latest.value;
  if (!window || window.status !== "scored" || !isCountingWindowReviewable(window)) return null;
  if (window.errorMessage) return window.errorMessage;

  const direction =
    window.overLimit && window.exitOverLimit
      ? "Walk-ins and walk-outs"
      : window.overLimit
        ? "Walk-ins"
        : "Walk-outs";
  return `${direction} exceeded the limit of ${MAX_ENTRANCE_WINDOW_COUNT}`;
});

const rows = computed(() => {
  const cfg = props.status?.config;
  const queue = props.status?.queue;
  return [
    {
      label: "Counter status",
      value: props.status ? (props.status.countConfigured ? "Ready" : "Missing API key") : "—",
    },
    {
      label: "Clip window",
      value: cfg
        ? `${cfg.clipDurationSec}s (+${cfg.clipOverlapSec}s @ ${cfg.clipFps}fps · ≥${Math.round(cfg.minEntryConfidence * 100)}%)`
        : "—",
    },
    {
      label: "Async queue",
      value: queue ? `${queue.active} scoring · ${queue.pending} queued` : "—",
    },
    {
      label: "Last window",
      value: latest.value
        ? `${windowSummary.value} (${formatClockTime(latest.value.windowStart)}–${formatClockTime(latest.value.windowEnd)})`
        : windowSummary.value,
      title: latest.value ? formatDateTime(latest.value.windowEnd) : undefined,
    },
    {
      label: "Window cameras",
      value: latest.value ? `${latest.value.cameraIds.length} angle(s)` : "—",
    },
    {
      label: "Updated",
      value: latest.value
        ? formatRelativeTime(
            latest.value.completedAt ?? latest.value.createdAt,
            now.value.getTime(),
          )
        : "—",
    },
  ];
});
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Window Telemetry</h2>
          <p class="text-xs text-muted">Latest Gemini Decision clip window</p>
        </div>
        <UBadge
          v-if="status"
          :color="status.countConfigured ? 'primary' : 'warning'"
          variant="subtle"
          :label="status.countConfigured ? 'Gemini Decisions' : 'Unconfigured'"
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

      <UAlert
        v-if="reviewNotice"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="reviewNotice"
        description="Open the review queue in Daily Entries to confirm the count."
      />

      <p v-else-if="latest?.errorMessage" class="text-xs text-error">
        {{ latest.errorMessage }}
      </p>

      <div v-if="confidenceBars.length > 0" class="space-y-3 border-t border-default pt-4">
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
