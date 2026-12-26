<script setup lang="ts">
const { status } = useCctvStatus();
const { controlling, control } = useMonitoringControl();

const isRunning = computed(() => status.value?.state === "running");
const label = computed(() => (isRunning.value ? "Stop monitoring" : "Start monitoring"));
const canStart = computed(() => {
  const current = status.value;
  return (
    current?.state === "stopped" &&
    current.countConfigured &&
    (current.cameras.some((cam) => cam.calibrated) ||
      current.tables.zones.length > 0 ||
      current.orders.configured)
  );
});
</script>

<template>
  <UTooltip :text="label">
    <UButton
      :icon="isRunning ? 'i-lucide-square' : 'i-lucide-play'"
      :aria-label="label"
      color="neutral"
      variant="ghost"
      :disabled="controlling || (!isRunning && !canStart)"
      :loading="controlling"
      @click="control(isRunning ? 'stop' : 'start')"
    />
  </UTooltip>
</template>
