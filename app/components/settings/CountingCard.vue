<script setup lang="ts">
import type { CountingConfigSummary } from "#shared/types/counter";
import type { CameraCountingMetadata } from "#shared/utils/settings";

const props = defineProps<{
  cameras: readonly Pick<CameraCountingMetadata, "referenceImage">[];
  hasGeminiApiKey: boolean;
  disabled?: boolean;
}>();

const geminiApiKey = defineModel<string>("geminiApiKey", { required: true });
const clearGeminiApiKey = defineModel<boolean>("clearGeminiApiKey", { required: true });
const counting = defineModel<CountingConfigSummary>("counting", { required: true });
const tokenEstimate = computed(() => estimateCountingTokens(counting.value, props.cameras));

const showApiKey = ref(false);

const resolutionItems: { label: string; value: VideoResolution }[] = [
  { label: "Low", value: "low" },
  { label: "Medium (sharper doorway detail)", value: "medium" },
];

const processingItems: { label: string; value: VideoProcessingMode }[] = [
  { label: "Auto (model chooses)", value: "auto" },
  { label: "Static (fixed frame sampling)", value: "static" },
  { label: "Agentic (adaptive video focus)", value: "agentic" },
];

const commonTimezones = [
  "UTC",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
];

function useBrowserTimezone() {
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (detected) counting.value.storeTimezone = detected;
}

function onToggleClear(value: boolean | "indeterminate") {
  const checked = value === true;
  clearGeminiApiKey.value = checked;
  if (checked) {
    geminiApiKey.value = "";
  }
}
</script>

<template>
  <div class="space-y-6">
    <UCard>
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold text-highlighted">Gemini Decisions API</h2>
            <p class="text-xs text-muted">
              Uses <code class="font-mono">gemini-decision-2</code> for entrance video windows and
              single-photo analysis.
            </p>
          </div>

          <UBadge
            :color="hasGeminiApiKey && !clearGeminiApiKey ? 'success' : 'warning'"
            variant="subtle"
            :label="hasGeminiApiKey && !clearGeminiApiKey ? 'Key saved' : 'No saved key'"
          />
        </div>
      </template>

      <div class="space-y-3">
        <UFormField
          name="geminiApiKey"
          label="Gemini API key"
          :help="
            clearGeminiApiKey
              ? 'Saved key will be removed when you save settings.'
              : hasGeminiApiKey
                ? 'Saved securely. Leave blank to keep; enter a new value to rotate.'
                : 'Required before starting live entrance counting or analyzing images.'
          "
        >
          <UInput
            id="settings-gemini-apiKey"
            v-model="geminiApiKey"
            :type="showApiKey ? 'text' : 'password'"
            autocomplete="new-password"
            :placeholder="hasGeminiApiKey ? '•••••••• (unchanged)' : 'AIza...'"
            :disabled="disabled || clearGeminiApiKey"
            class="w-full font-mono"
          >
            <template #trailing>
              <button
                type="button"
                class="text-muted hover:text-default"
                @click="showApiKey = !showApiKey"
              >
                <UIcon :name="showApiKey ? 'i-lucide-eye-off' : 'i-lucide-eye'" class="size-4" />
              </button>
            </template>
          </UInput>
        </UFormField>

        <UCheckbox
          v-if="hasGeminiApiKey"
          id="settings-gemini-clear"
          :model-value="clearGeminiApiKey"
          label="Remove saved Gemini API key"
          :disabled="disabled"
          @update:model-value="onToggleClear"
        />
      </div>
    </UCard>

    <UCard>
      <template #header>
        <div>
          <h2 class="text-base font-semibold text-highlighted">
            Entrance Clip &amp; Window Config
          </h2>
          <p class="text-xs text-muted">
            Controls synchronized multi-angle MP4 windowing, overlap context, and store midnight
            rollover.
          </p>
        </div>
      </template>

      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField
          name="counting.storeTimezone"
          label="Store timezone (IANA)"
          help="Daily counts roll over at midnight in this timezone."
          class="sm:col-span-2"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UInput
              id="settings-counting-timezone"
              v-model="counting.storeTimezone"
              list="store-timezone-suggestions"
              placeholder="Asia/Bangkok"
              :disabled="disabled"
              class="min-w-60 flex-1 font-mono"
            />
            <UButton
              icon="i-lucide-globe"
              label="Use Browser TZ"
              color="neutral"
              variant="outline"
              size="sm"
              :disabled="disabled"
              @click="useBrowserTimezone"
            />
          </div>
          <datalist id="store-timezone-suggestions">
            <option v-for="tz in commonTimezones" :key="tz" :value="tz" />
          </datalist>
        </UFormField>

        <UFormField
          name="counting.storeCapacity"
          label="Store capacity (customers)"
          help="Set how many customers the store can handle at once. Leave blank to hide utilization."
        >
          <UInputNumber
            :model-value="counting.storeCapacity ?? undefined"
            :min="1"
            :step="1"
            :disabled="disabled"
            class="w-full"
            @update:model-value="counting.storeCapacity = $event ?? null"
          />
        </UFormField>

        <UFormField
          name="counting.clipDurationSec"
          label="Clip window duration (seconds)"
          help="5 to 60 seconds per scored window (30s recommended to reduce boundary splits)."
        >
          <UInputNumber
            v-model="counting.clipDurationSec"
            :min="5"
            :max="60"
            :step="1"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>

        <UFormField
          name="counting.clipOverlapSec"
          label="Leading context overlap (seconds)"
          help="0 to 5 seconds prepended as [CONTEXT] (set 0 to disable overlap)."
        >
          <UInputNumber
            v-model="counting.clipOverlapSec"
            :min="0"
            :max="5"
            :step="0.5"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>

        <UFormField
          name="counting.clipFps"
          label="Clip frame rate (FPS)"
          help="2 to 5 FPS encoded into MP4 clips."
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
          name="counting.minEntryConfidence"
          label="Minimum crossing confidence"
          help="Apply the same confidence threshold to walk-ins and walk-outs."
        >
          <UInputNumber
            v-model="counting.minEntryConfidence"
            :min="0.5"
            :max="0.99"
            :step="0.05"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>

        <UFormField name="counting.videoResolution" label="Gemini video resolution">
          <USelect
            v-model="counting.videoResolution"
            :items="resolutionItems"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>

        <UFormField name="counting.videoProcessing" label="Gemini video processing">
          <USelect
            v-model="counting.videoProcessing"
            :items="processingItems"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>
      </div>

      <div class="mt-5 space-y-2 border-t border-default pt-4">
        <h3 class="text-sm font-medium text-highlighted">Estimated Gemini usage and cost</h3>
        <p v-if="!cameras.length" class="text-sm text-muted">
          Enable a configured camera for entrance counting to see an estimate.
        </p>
        <p v-else-if="!tokenEstimate" class="text-sm text-muted">
          Enter valid counting settings to see an estimate.
        </p>
        <template v-else>
          <dl class="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <div>
              <dt class="text-muted">Per window</dt>
              <dd class="font-semibold text-highlighted">
                ≈{{ formatCompact(tokenEstimate.perWindow) }} tokens
                <span class="font-normal text-muted">
                  · ≈{{ formatEstimatedCountingCost(tokenEstimate.perWindow) }}
                </span>
              </dd>
            </div>
            <div>
              <dt class="text-muted">Per hour of continuous counting</dt>
              <dd class="font-semibold text-highlighted">
                ≈{{ formatCompact(tokenEstimate.perHour) }} tokens
                <span class="font-normal text-muted">
                  · ≈{{ formatEstimatedCountingCost(tokenEstimate.perHour) }}
                </span>
              </dd>
            </div>
          </dl>
          <p class="text-xs text-muted">
            Gemini Decision 2 costs {{ formatEstimatedCountingCost(1_000_000) }} per 1M input tokens
            in USD on the paid tier.
            <a href="https://aistudio.google.com/docs/pricing#gemini-decision-2" class="underline"
              >Google pricing</a
            >
          </p>
          <p class="text-xs text-muted">
            Assumes static sampling at 1 FPS, including overlap, prompts, and reference images. Auto
            and Agentic usage may vary.
          </p>
        </template>
      </div>
    </UCard>
  </div>
</template>
