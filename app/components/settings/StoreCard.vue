<script setup lang="ts">
import type { CountingConfigSummary } from "#shared/types/counter";

defineProps<{
  disabled?: boolean;
}>();

const counting = defineModel<CountingConfigSummary>({ required: true });

const timezones = computed(() =>
  // Browsers may leave out UTC and older names such as Asia/Calcutta.
  [
    ...new Set(["UTC", counting.value.storeTimezone, ...Intl.supportedValuesOf("timeZone")]),
  ].toSorted(),
);

function useDeviceTimezone() {
  counting.value.storeTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
}
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="text-base font-semibold text-highlighted">Store</h2>
      <p class="text-sm text-muted">Basic facts about the store you are monitoring.</p>
    </template>

    <div class="divide-y divide-default">
      <UFormField
        v-bind="SETTINGS_ROW"
        name="counting.storeTimezone"
        label="Timezone"
        description="Daily totals start again at midnight in this timezone."
      >
        <USelectMenu
          id="settings-counting-timezone"
          v-model="counting.storeTimezone"
          :items="timezones"
          icon="i-lucide-globe"
          virtualize
          :disabled="disabled"
          class="w-full"
        />
        <UButton
          type="button"
          label="Use this device's timezone"
          variant="link"
          size="xs"
          class="mt-1 px-0"
          :disabled="disabled"
          @click="useDeviceTimezone"
        />
      </UFormField>

      <UFormField
        v-bind="SETTINGS_ROW"
        name="counting.storeCapacity"
        label="Capacity"
        description="How many customers fit in the store at once. Leave blank to hide how full it is."
      >
        <UInputNumber
          :model-value="counting.storeCapacity ?? undefined"
          :min="1"
          :step="1"
          placeholder="Not set"
          :disabled="disabled"
          class="w-full"
          @update:model-value="counting.storeCapacity = $event ?? null"
        />
      </UFormField>
    </div>
  </UCard>
</template>
