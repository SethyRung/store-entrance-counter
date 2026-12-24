<script setup lang="ts">
const props = defineProps<{
  occupancy: number | null;
  capacity: number | null;
}>();

const usage = computed(() => {
  const { occupancy, capacity } = props;
  if (occupancy === null || capacity === null) return null;

  return {
    available: capacity - occupancy,
    percent: Math.floor((occupancy * 100) / capacity),
    badge: getOccupancyStatus(occupancy, capacity),
    valueText: `${formatNumber(occupancy)} of ${formatNumber(capacity)} customers`,
  };
});

const value = computed(() => {
  const { occupancy, capacity } = props;
  const count = occupancy === null ? "—" : formatNumber(occupancy);
  return capacity === null ? count : `${count} / ${formatNumber(capacity)}`;
});

const hint = computed(() => {
  if (props.capacity === null) return "Set store capacity in Settings";
  if (!usage.value) return undefined;

  const { available } = usage.value;
  if (available < 0) {
    return `${formatNumber(-available)} ${available === -1 ? "customer" : "customers"} over capacity`;
  }
  return `${formatNumber(available)} ${available === 1 ? "spot" : "spots"} available`;
});
</script>

<template>
  <MetricCard
    label="Estimated Customers Inside"
    :value="value"
    :hint="hint"
    :badge="usage?.badge"
    :warn="usage !== null && usage.available <= 0"
    icon="i-lucide-users"
  >
    <UProgress
      v-if="usage"
      :model-value="Math.min(usage.percent, 100)"
      :color="usage.badge.color"
      :get-value-label="() => 'Store capacity used'"
      :get-value-text="() => usage?.valueText"
      :ui="{ status: 'w-full min-w-0 justify-between gap-2 transition-none' }"
      size="sm"
      class="mt-3"
    >
      <template #status>
        <span>Capacity used</span>
        <span class="font-medium tabular-nums text-highlighted">
          {{ formatNumber(usage.percent) }}%
        </span>
      </template>
    </UProgress>
    <template v-else-if="capacity !== null">
      <div class="mt-3 h-1 rounded-full bg-accented" aria-hidden="true" />
      <span class="sr-only">Occupancy unavailable</span>
    </template>
  </MetricCard>
</template>
