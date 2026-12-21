<script setup lang="ts">
import type { GeminiMode } from "#shared/utils/settings";

defineProps<{
  hasGeminiApiKey: boolean;
  disabled?: boolean;
}>();

const geminiMode = defineModel<GeminiMode>("geminiMode", { required: true });
const geminiApiKey = defineModel<string>("geminiApiKey", { required: true });
const clearGeminiApiKey = defineModel<boolean>("clearGeminiApiKey", { required: true });

const showApiKey = ref(false);

const modeOptions = [
  {
    label: "Mock mode",
    value: "mock",
    description: "Returns a fixed count of 3 for testing without calling the Gemini API.",
  },
  {
    label: "Live Gemini Decisions",
    value: "live",
    description: "Uses gemini-decision-2 to count people on uploaded photos and 5s CCTV frames.",
  },
];

function onToggleClear(value: boolean | "indeterminate") {
  const checked = value === true;
  clearGeminiApiKey.value = checked;
  if (checked) {
    geminiApiKey.value = "";
  }
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Counting Mode &amp; Gemini API</h2>
          <p class="text-xs text-muted">
            Choose between deterministic mock counts or live Gemini Decisions inference.
          </p>
        </div>

        <UBadge
          :color="hasGeminiApiKey && !clearGeminiApiKey ? 'success' : 'neutral'"
          variant="subtle"
          :label="hasGeminiApiKey && !clearGeminiApiKey ? 'Key saved' : 'No saved key'"
        />
      </div>
    </template>

    <div class="space-y-6">
      <UFormField name="geminiMode" label="Counting engine">
        <URadioGroup
          id="settings-gemini-mode"
          v-model="geminiMode"
          :items="modeOptions"
          variant="card"
          :disabled="disabled"
          class="w-full"
        />
      </UFormField>

      <div class="space-y-2 border-t border-default pt-5">
        <UFormField
          name="geminiApiKey"
          label="Gemini API key"
          :required="geminiMode === 'live' && (!hasGeminiApiKey || clearGeminiApiKey)"
          :help="
            clearGeminiApiKey
              ? 'Saved key will be removed when you save settings.'
              : hasGeminiApiKey
                ? 'Saved securely. Leave blank to keep; enter a new value to rotate.'
                : 'Required when Live Gemini Decisions mode is selected.'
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
    </div>
  </UCard>
</template>
