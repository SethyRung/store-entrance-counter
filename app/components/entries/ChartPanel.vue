<script setup lang="ts">
import type { DailyCustomerEntry } from "#shared/types/counter";

const props = defineProps<{
  entries: DailyCustomerEntry[];
  loading?: boolean;
}>();

const emit = defineEmits<{
  edit: [entry: DailyCustomerEntry];
  create: [];
}>();

const hovered = ref<DailyCustomerEntry | null>(null);

const peak = computed(() => props.entries.reduce((max, item) => Math.max(max, item.entries), 0));

const activeEntry = computed(
  () => hovered.value ?? props.entries[props.entries.length - 1] ?? null,
);

const entryByDate = computed(() => new Map(props.entries.map((item) => [item.date, item])));
const chartData = computed(() =>
  props.entries.map((item) => ({ date: item.date, entries: item.entries })),
);
const categories = [{ key: "entries" as const, label: "Entries", color: "primary" }];

function resolveEntry(point: { datum?: { x?: unknown }; xValue?: unknown } | null) {
  const key = point?.datum?.x ?? point?.xValue;
  return typeof key === "string" ? (entryByDate.value.get(key) ?? null) : null;
}

function onFocusChange(point: { datum?: { x?: unknown }; xValue?: unknown } | null) {
  hovered.value = resolveEntry(point);
}

function onSelect(point: { datum?: { x?: unknown }; xValue?: unknown } | null) {
  const entry = resolveEntry(point);
  if (entry) emit("edit", entry);
}

function peakShare(value: number): string {
  if (peak.value <= 0) return "0%";
  return formatPercent(value / peak.value);
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Daily Traffic Trend</h2>
          <p class="text-xs text-muted">
            {{
              entries.length > 0
                ? `Confirmed customer entries across ${entries.length} recorded day${entries.length === 1 ? "" : "s"}. Click any point to edit.`
                : "Recorded daily totals appear chronologically across the selected date range."
            }}
          </p>
        </div>

        <div v-if="activeEntry" class="flex flex-wrap items-center gap-2">
          <UBadge color="neutral" variant="subtle" :label="formatCalendarDate(activeEntry.date)" />
          <UBadge
            color="primary"
            variant="soft"
            :label="`${formatNumber(activeEntry.entries)} entries (${peakShare(activeEntry.entries)})`"
          />
        </div>
      </div>
    </template>

    <div v-if="loading && entries.length === 0" class="flex h-56 items-center justify-center">
      <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin text-muted" />
    </div>

    <div v-else-if="entries.length === 0" class="py-6">
      <UEmpty
        icon="i-lucide-trending-up"
        variant="naked"
        title="No recorded days in this range"
        description="Log a confirmed doorway entry total or widen the date filter."
      >
        <template #actions>
          <UButton
            icon="i-lucide-plus"
            label="Log daily entries"
            color="primary"
            size="sm"
            @click="emit('create')"
          />
        </template>
      </UEmpty>
    </div>

    <UChart
      v-else
      type="area"
      curve="monotone"
      index="date"
      points
      :height="260"
      :data="chartData"
      :categories="categories"
      :format="formatNumber"
      @focus-change="onFocusChange"
      @select="onSelect"
    />
  </UCard>
</template>
