<script setup lang="ts">
import type { TableDiaryConfig } from "#shared/types/tables";

const props = defineProps<{
  /** Cameras with at least one zone. */
  cameraCount: number;
  disabled?: boolean;
}>();

const config = defineModel<TableDiaryConfig>({ required: true });

const checksPerHour = computed(() =>
  Math.round((3600 / config.value.checkIntervalSec) * props.cameraCount),
);
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="text-base font-semibold text-highlighted">Table Diary</h2>
      <p class="text-xs text-muted">
        Checks tables and the queue from still frames. Mark the areas per camera in the Cameras tab.
      </p>
    </template>

    <UFormField
      name="tableDiary.checkIntervalSec"
      label="Check interval (seconds)"
      help="15 to 120 seconds. A table changes state after two matching checks."
      class="sm:max-w-sm"
    >
      <UInputNumber
        v-model="config.checkIntervalSec"
        :min="MIN_TABLE_CHECK_INTERVAL_SEC"
        :max="MAX_TABLE_CHECK_INTERVAL_SEC"
        :step="5"
        :disabled="disabled"
        class="w-full"
      />
    </UFormField>

    <p class="mt-4 text-sm text-muted">
      <template v-if="cameraCount">
        ≈{{ formatNumber(checksPerHour) }} paid Gemini requests per hour across
        {{ cameraCount }} camera(s).
      </template>
      <template v-else>No tables are set up yet, so Table Diary makes no requests.</template>
    </p>
  </UCard>
</template>
