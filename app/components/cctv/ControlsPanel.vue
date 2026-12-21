<script setup lang="ts">
import type { CctvStatus, CountingAction } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus | null;
  selectedCameraId: string;
  controlling: boolean;
}>();

const emit = defineEmits<{
  control: [action: CountingAction, cameraId?: string];
  "update:selectedCameraId": [value: string];
}>();

const pendingToggle = ref<"session" | "pause" | null>(null);

const cameras = computed(() => props.status?.cameras ?? []);
const cameraItems = computed(() =>
  cameras.value.map((cam) => ({ label: cam.label, value: cam.id })),
);
const sessionState = computed(() => props.status?.state ?? null);
const isSessionLocked = computed(
  () => sessionState.value === "running" || sessionState.value === "paused",
);
const isPaused = computed(() => sessionState.value === "paused");

const canStart = computed(
  () =>
    sessionState.value === "stopped" &&
    cameras.value.length > 0 &&
    Boolean(props.selectedCameraId) &&
    Boolean(props.status?.countConfigured) &&
    !props.controlling,
);

const counterMisconfigured = computed(
  () => props.status?.countMode === "live" && !props.status?.countConfigured,
);

watch(
  () => props.controlling,
  (next) => {
    if (!next) pendingToggle.value = null;
  },
);

function handleToggle(kind: "session" | "pause", action: CountingAction, cameraId?: string) {
  pendingToggle.value = kind;
  emit("control", action, cameraId);
}
</script>

<template>
  <UCard>
    <template #header>
      <div>
        <h2 class="text-base font-semibold text-highlighted">Worker Controls</h2>
      </div>
    </template>

    <div class="space-y-4">
      <UAlert
        v-if="counterMisconfigured"
        color="warning"
        variant="subtle"
        icon="i-lucide-key-round"
        title="Gemini API key missing"
        description="Live mode is configured without a saved Gemini API key. Add one or switch to mock mode in Settings."
      >
        <template #actions>
          <UButton
            icon="i-lucide-settings"
            label="Open Settings"
            color="neutral"
            variant="outline"
            size="xs"
            to="/settings"
          />
        </template>
      </UAlert>

      <UAlert
        v-if="status?.countError"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Frame analysis failed"
        description="The worker will retry automatically on the next 5-second sampling window."
      />

      <UFormField
        label="Target camera"
        :description="
          isSessionLocked
            ? 'Stop the active session before switching cameras.'
            : 'Camera sampled when counting starts.'
        "
      >
        <USelect
          :model-value="status?.cameraId ?? selectedCameraId"
          :items="cameraItems"
          placeholder="No camera configured"
          :disabled="isSessionLocked || cameras.length <= 1 || controlling"
          class="w-full"
          @update:model-value="(val) => val && emit('update:selectedCameraId', String(val))"
        />
      </UFormField>

      <div class="grid grid-cols-2 gap-2">
        <UToggle
          :model-value="isSessionLocked"
          :icon="isSessionLocked ? 'i-lucide-square' : 'i-lucide-play'"
          :label="isSessionLocked ? 'Stop' : 'Start'"
          color="primary"
          variant="solid"
          active-color="error"
          active-variant="subtle"
          block
          :disabled="controlling || (!isSessionLocked && !canStart)"
          :loading="controlling && pendingToggle === 'session'"
          @update:model-value="
            (active) =>
              handleToggle(
                'session',
                active ? 'start' : 'stop',
                active ? selectedCameraId : undefined,
              )
          "
        />

        <UToggle
          :model-value="isPaused"
          :icon="isPaused ? 'i-lucide-rotate-cw' : 'i-lucide-pause'"
          :label="isPaused ? 'Resume' : 'Pause'"
          color="neutral"
          variant="outline"
          active-color="warning"
          active-variant="subtle"
          block
          :disabled="!isSessionLocked || controlling"
          :loading="controlling && pendingToggle === 'pause'"
          @update:model-value="(paused) => handleToggle('pause', paused ? 'pause' : 'resume')"
        />
      </div>
    </div>
  </UCard>
</template>
