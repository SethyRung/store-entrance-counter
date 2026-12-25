<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus | null;
  controlling: boolean;
}>();

const emit = defineEmits<{
  control: [action: CountingAction];
}>();

const pendingToggle = ref<"session" | "pause" | null>(null);

const cameras = computed(() => props.status?.cameras ?? []);
const enabledCameras = computed(() => cameras.value.filter((cam) => cam.enabledForCounting));
const calibratedCount = computed(() => enabledCameras.value.filter((cam) => cam.calibrated).length);
const sessionState = computed(() => props.status?.state ?? null);
const isSessionLocked = computed(
  () => sessionState.value === "running" || sessionState.value === "paused",
);
const isPaused = computed(() => sessionState.value === "paused");

const tableCount = computed(
  () => props.status?.tables.zones.filter((zone) => zone.kind === "table").length ?? 0,
);
const hasTableZones = computed(() => Boolean(props.status?.tables.zones.length));

const canStart = computed(
  () =>
    sessionState.value === "stopped" &&
    (enabledCameras.value.length > 0 || hasTableZones.value) &&
    Boolean(props.status?.countConfigured) &&
    !props.controlling,
);

const counterMisconfigured = computed(
  () => Boolean(props.status) && !props.status?.countConfigured,
);

const nothingToMonitor = computed(
  () => Boolean(props.status) && !enabledCameras.value.length && !hasTableZones.value,
);

watch(
  () => props.controlling,
  (next) => {
    if (!next) pendingToggle.value = null;
  },
);

function handleToggle(kind: "session" | "pause", action: CountingAction) {
  pendingToggle.value = kind;
  emit("control", action);
}
</script>

<template>
  <UCard>
    <template #header>
      <div>
        <h2 class="text-base font-semibold text-highlighted">Monitoring Controls</h2>
      </div>
    </template>

    <div class="space-y-4">
      <UAlert
        v-if="counterMisconfigured"
        color="warning"
        variant="subtle"
        icon="i-lucide-key-round"
        title="Gemini API key missing"
        description="Save a Gemini API key in Settings before starting."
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
        v-else-if="nothingToMonitor"
        color="warning"
        variant="subtle"
        icon="i-lucide-camera-off"
        title="Nothing to monitor"
        description="Enable entrance counting or set up tables for at least one camera in Settings."
      >
        <template #actions>
          <UButton
            icon="i-lucide-settings"
            label="Configure Cameras"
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
        title="Window scoring failed"
        description="Check the latest window error below; capture continues automatically."
      />

      <div class="rounded-lg border border-default bg-muted/20 px-3 py-2.5 text-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="text-muted">Entrance group</span>
          <span class="font-medium text-highlighted">
            {{ enabledCameras.length }} / {{ cameras.length }} camera{{
              cameras.length === 1 ? "" : "s"
            }}
          </span>
        </div>
        <div class="mt-1 flex items-center justify-between gap-2">
          <span class="text-muted">Doorway calibrated</span>
          <span class="font-medium text-highlighted">
            {{ calibratedCount }} / {{ enabledCameras.length }}
          </span>
        </div>
        <div class="mt-1 flex items-center justify-between gap-2">
          <span class="text-muted">Table Diary</span>
          <span class="font-medium text-highlighted">
            {{ tableCount }} table{{ tableCount === 1 ? "" : "s" }}
          </span>
        </div>
      </div>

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
          @update:model-value="(active) => handleToggle('session', active ? 'start' : 'stop')"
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
