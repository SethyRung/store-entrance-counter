<script setup lang="ts">
import type { CountingConfigSummary } from "#shared/types/counter";
import type { TableDiaryConfig } from "#shared/types/tables";

defineProps<{
  disabled?: boolean;
}>();

const counting = defineModel<CountingConfigSummary>("counting", { required: true });
const tableDiary = defineModel<TableDiaryConfig>("tableDiary", { required: true });
const advancedOpen = defineModel<boolean>("advancedOpen", { required: true });

const seconds = { style: "unit", unit: "second", unitDisplay: "long" } as const;

const resolutionItems: { label: string; value: VideoResolution }[] = [
  { label: "Low", value: "low" },
  { label: "Medium (sharper)", value: "medium" },
];

const processingItems: { label: string; value: VideoProcessingMode }[] = [
  { label: "Auto", value: "auto" },
  { label: "Static", value: "static" },
  { label: "Agentic", value: "agentic" },
];
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="text-base font-semibold text-highlighted">Monitoring</h2>
      <p class="text-sm text-muted">How often the app looks at your cameras.</p>
    </template>

    <div class="divide-y divide-default">
      <UFormField
        v-bind="SETTINGS_ROW"
        name="counting.clipDurationSec"
        label="Clip length"
        description="People and orders are counted from video clips this long. 5 to 60 seconds; 30 works well for most stores."
      >
        <UInputNumber
          v-model="counting.clipDurationSec"
          :min="5"
          :max="60"
          :step="1"
          :format-options="seconds"
          :disabled="disabled"
          class="w-full"
        />
      </UFormField>

      <UFormField
        v-bind="SETTINGS_ROW"
        name="tableDiary.checkIntervalSec"
        label="Check tables every"
        :description="`${MIN_TABLE_CHECK_INTERVAL_SEC} to ${MAX_TABLE_CHECK_INTERVAL_SEC} seconds. A table changes state after two matching checks.`"
      >
        <UInputNumber
          v-model="tableDiary.checkIntervalSec"
          :min="MIN_TABLE_CHECK_INTERVAL_SEC"
          :max="MAX_TABLE_CHECK_INTERVAL_SEC"
          :step="5"
          :format-options="seconds"
          :disabled="disabled"
          class="w-full"
        />
      </UFormField>
    </div>

    <UCollapsible
      v-model:open="advancedOpen"
      :unmount-on-hide="false"
      class="mt-4 border-t border-default pt-4"
    >
      <UButton
        type="button"
        label="Advanced"
        color="neutral"
        variant="ghost"
        class="group -ms-2.5"
        trailing-icon="i-lucide-chevron-down"
        :ui="{
          trailingIcon: 'transition-transform group-data-[state=open]:rotate-180',
        }"
      />

      <template #content>
        <p class="pt-1 pb-4 text-sm text-muted">
          These affect accuracy and cost. Change them only if counts are often wrong.
        </p>

        <div class="divide-y divide-default">
          <UFormField
            v-bind="SETTINGS_ROW"
            name="counting.minEntryConfidence"
            label="Minimum confidence"
            description="How sure Gemini must be before a person or an order is counted. 50% to 99%."
          >
            <UInputNumber
              v-model="counting.minEntryConfidence"
              :min="0.5"
              :max="0.99"
              :step="0.05"
              :step-snapping="false"
              :format-options="{ style: 'percent' }"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-bind="SETTINGS_ROW"
            name="counting.clipOverlapSec"
            label="Clip overlap"
            description="Footage from just before each clip, so people caught mid-doorway are not missed. 0 to 5 seconds."
          >
            <UInputNumber
              v-model="counting.clipOverlapSec"
              :min="0"
              :max="5"
              :step="0.5"
              :format-options="seconds"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-bind="SETTINGS_ROW"
            name="counting.clipFps"
            label="Frames per second"
            description="More frames make movement clearer. 2 to 5."
          >
            <UInputNumber
              v-model="counting.clipFps"
              :min="2"
              :max="5"
              :step="1"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-bind="SETTINGS_ROW"
            name="counting.videoResolution"
            label="Video detail"
            description="Medium shows the doorway more clearly but costs more."
          >
            <USelect
              v-model="counting.videoResolution"
              :items="resolutionItems"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-bind="SETTINGS_ROW"
            name="counting.videoProcessing"
            label="Video processing"
            description="Auto lets Gemini choose. Static looks at evenly spaced frames. Agentic focuses on the moments that matter."
          >
            <USelect
              v-model="counting.videoProcessing"
              :items="processingItems"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>
        </div>
      </template>
    </UCollapsible>
  </UCard>
</template>
