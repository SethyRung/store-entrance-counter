<script setup lang="ts">
defineProps<{
  hasGeminiApiKey: boolean;
  disabled?: boolean;
}>();

const geminiApiKey = defineModel<string>("geminiApiKey", { required: true });
const clearGeminiApiKey = defineModel<boolean>("clearGeminiApiKey", { required: true });

const showApiKey = ref(false);

function onToggleClear(value: boolean | "indeterminate") {
  clearGeminiApiKey.value = value === true;
  if (clearGeminiApiKey.value) geminiApiKey.value = "";
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Gemini</h2>
          <p class="text-sm text-muted">
            The Google AI service that counts people and reads tables.
          </p>
        </div>
        <UBadge
          :color="hasGeminiApiKey && !clearGeminiApiKey ? 'success' : 'warning'"
          variant="subtle"
          :label="hasGeminiApiKey && !clearGeminiApiKey ? 'Key saved' : 'No saved key'"
        />
      </div>
    </template>

    <UFormField
      v-bind="SETTINGS_ROW"
      name="geminiApiKey"
      label="Gemini API key"
      :description="
        clearGeminiApiKey
          ? 'The saved key will be removed when you save settings.'
          : hasGeminiApiKey
            ? 'Stored encrypted. Leave blank to keep it, or enter a new key to replace it.'
            : 'Needed before monitoring can start.'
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
            :aria-label="showApiKey ? 'Hide API key' : 'Show API key'"
            @click="showApiKey = !showApiKey"
          >
            <UIcon :name="showApiKey ? 'i-lucide-eye-off' : 'i-lucide-eye'" class="size-4" />
          </button>
        </template>
      </UInput>
      <UCheckbox
        v-if="hasGeminiApiKey"
        id="settings-gemini-clear"
        :model-value="clearGeminiApiKey"
        label="Remove saved key"
        :disabled="disabled"
        class="mt-3"
        @update:model-value="onToggleClear"
      />
    </UFormField>
  </UCard>
</template>
