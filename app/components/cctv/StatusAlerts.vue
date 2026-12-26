<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus;
}>();

const setupAlert = computed(() => {
  const { countConfigured, cameras, tables, orders } = props.status;
  if (!countConfigured) {
    return {
      icon: "i-lucide-key-round",
      title: "Gemini API key missing",
      description: "Save a Gemini API key in Settings before starting.",
      to: "/settings?tab=gemini",
    };
  }
  if (!cameras.some((cam) => cam.calibrated) && !tables.zones.length && !orders.configured) {
    return {
      icon: "i-lucide-camera-off",
      title: "Nothing to monitor",
      description: "Set up a doorway, tables, or a counter on at least one camera in Settings.",
      to: "/settings",
    };
  }
  return null;
});

const reviewReason = computed(() => {
  const window = props.status.latestWindow;
  if (window?.status !== "scored" || !isCountingWindowReviewable(window)) return null;
  if (window.errorMessage) return window.errorMessage;

  const direction =
    window.overLimit && window.exitOverLimit
      ? "Walk-ins and walk-outs"
      : window.overLimit
        ? "Walk-ins"
        : "Walk-outs";
  return `${direction} exceeded the limit of ${MAX_ENTRANCE_WINDOW_COUNT}.`;
});
</script>

<template>
  <UAlert
    v-if="setupAlert"
    color="warning"
    variant="subtle"
    :icon="setupAlert.icon"
    :title="setupAlert.title"
    :description="setupAlert.description"
    orientation="horizontal"
    :actions="[
      {
        label: 'Open Settings',
        icon: 'i-lucide-settings',
        color: 'neutral',
        variant: 'outline',
        to: setupAlert.to,
      },
    ]"
  />

  <UAlert
    v-if="reviewReason"
    color="warning"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    title="Last window needs review"
    :description="reviewReason"
    orientation="horizontal"
    :actions="[
      {
        label: 'Open Daily Entries',
        icon: 'i-lucide-calendar-check',
        color: 'neutral',
        variant: 'outline',
        to: '/entries',
      },
    ]"
  />
  <UAlert
    v-else-if="status.countError"
    color="error"
    variant="subtle"
    icon="i-lucide-circle-alert"
    title="Window scoring failed"
    :description="status.latestWindow?.errorMessage ?? 'The last clip could not be counted.'"
  />

  <template v-if="status.state === 'running' && status.orders.configured">
    <UAlert
      v-if="status.orders.error"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Orders could not be counted"
      :description="status.orders.error"
    />
    <UAlert
      v-else-if="status.orders.noRecentOrders"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Many walk-ins but no orders"
      description="Nobody ordered in the last 30 minutes. The entrance may be counting staff or people passing by, or the counter camera may be blocked."
    />
  </template>
</template>
