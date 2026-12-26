<script setup lang="ts">
import type { OrderStatus } from "#shared/types/counter";

const props = defineProps<{
  occupancy: number | null;
  capacity: number | null;
  walkIns: number | null;
  walkOuts: number | null;
  /** Null when no camera counts orders. */
  orders: OrderStatus | null;
}>();

const RING_RADIUS = 54;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const usage = computed(() => {
  const { occupancy, capacity } = props;
  if (occupancy === null || capacity === null) return null;
  return {
    available: capacity - occupancy,
    fraction: Math.min(occupancy / capacity, 1),
    badge: getOccupancyStatus(occupancy, capacity),
  };
});

const hint = computed(() => {
  if (props.capacity === null) return null;
  if (!usage.value) return "No estimate yet";

  const { available } = usage.value;
  if (available < 0) {
    return `${formatNumber(-available)} ${available === -1 ? "customer" : "customers"} over capacity`;
  }
  return `${formatNumber(available)} ${available === 1 ? "spot" : "spots"} available`;
});

const flows = computed(() => [
  { label: "Walk-ins", icon: "i-lucide-log-in", value: props.walkIns },
  { label: "Walk-outs", icon: "i-lucide-log-out", value: props.walkOuts },
  ...(props.orders
    ? [
        {
          label: "Orders",
          icon: "i-lucide-shopping-bag",
          value: props.orders.today?.orders ?? null,
        },
        {
          label: "Ordered by",
          icon: "i-lucide-users",
          value: props.orders.today?.people ?? null,
        },
      ]
    : []),
]);

function formatCount(value: number | null) {
  return value === null ? "—" : formatNumber(value);
}
</script>

<template>
  <UCard
    :ui="{
      root: 'flex flex-col',
      body: 'flex flex-1 flex-col gap-6 sm:flex-row sm:items-center lg:flex-col lg:items-stretch',
    }"
  >
    <template #header>
      <div class="flex min-h-8 items-center justify-between gap-3">
        <h2 class="text-base font-semibold text-highlighted">Customers Today</h2>
        <UBadge
          v-if="usage"
          :label="usage.badge.label"
          :color="usage.badge.color"
          variant="subtle"
          size="sm"
        />
      </div>
    </template>

    <div class="flex flex-1 flex-col items-center justify-center gap-3">
      <div class="relative size-44">
        <svg viewBox="0 0 120 120" class="size-full -rotate-90" aria-hidden="true">
          <circle
            cx="60"
            cy="60"
            :r="RING_RADIUS"
            fill="none"
            stroke="var(--ui-bg-accented)"
            stroke-width="7"
          />
          <circle
            v-if="usage && usage.fraction > 0"
            cx="60"
            cy="60"
            :r="RING_RADIUS"
            fill="none"
            :stroke="`var(--ui-${usage.badge.color})`"
            stroke-width="7"
            stroke-linecap="round"
            :stroke-dasharray="`${usage.fraction * RING_LENGTH} ${RING_LENGTH}`"
            class="transition-[stroke-dasharray] duration-500 motion-reduce:transition-none"
          />
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span class="text-xs text-muted">Estimated inside</span>
          <span class="text-4xl font-semibold tracking-tight tabular-nums text-highlighted">
            {{ formatCount(occupancy) }}
          </span>
          <span v-if="capacity !== null" class="text-xs tabular-nums text-muted">
            of {{ formatNumber(capacity) }}
          </span>
        </div>
      </div>

      <p v-if="hint" class="text-sm text-muted">{{ hint }}</p>
      <UButton
        v-else
        label="Set store capacity"
        to="/settings?tab=store"
        color="neutral"
        variant="link"
        size="sm"
      />
    </div>

    <dl class="grid flex-1 grid-cols-2 gap-3 lg:flex-none">
      <div v-for="flow in flows" :key="flow.label" class="rounded-lg bg-elevated/50 p-3">
        <dt class="flex items-center gap-1.5 text-xs text-muted">
          <UIcon :name="flow.icon" class="size-3.5 shrink-0" />
          {{ flow.label }}
        </dt>
        <dd class="mt-1 text-2xl font-semibold tabular-nums text-highlighted">
          {{ formatCount(flow.value) }}
        </dd>
      </div>
    </dl>

    <p v-if="orders?.missedWalkIns" class="text-xs text-muted">
      Estimated inside includes {{ formatNumber(orders.missedWalkIns) }} people who ordered but were
      missed at the door.
    </p>
  </UCard>
</template>
