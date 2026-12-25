<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

const props = defineProps<{
  status: CctvStatus | null;
  selectedCameraId: string;
}>();

const emit = defineEmits<{
  "update:selectedCameraId": [value: string];
}>();

const cameras = computed(() => props.status?.cameras ?? []);
const cameraItems = computed(() =>
  cameras.value.map((cam) => ({ label: cam.label, value: cam.id })),
);
const activeCamera = computed(() => cameras.value.find((cam) => cam.id === props.selectedCameraId));
const activeLabel = computed(() => activeCamera.value?.label ?? props.selectedCameraId);
const latestWindow = computed(() => props.status?.latestWindow ?? null);
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Camera Preview</h2>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <USelect
            v-if="cameras.length > 1"
            :model-value="selectedCameraId"
            :items="cameraItems"
            class="min-w-28"
            @update:model-value="(val) => val && emit('update:selectedCameraId', String(val))"
          />
        </div>
      </div>
    </template>

    <div
      v-if="cameras.length === 0"
      class="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed border-default bg-muted/30"
    >
      <UEmpty
        icon="i-lucide-video-off"
        variant="naked"
        title="No cameras configured"
        description="Configure your RTSP cameras and counting engine in Settings."
      >
        <template #actions>
          <UButton
            icon="i-lucide-settings"
            label="Open Settings"
            color="primary"
            size="sm"
            to="/settings"
          />
        </template>
      </UEmpty>
    </div>

    <CctvLiveFrame v-else :camera-id="activeCamera?.id ?? ''" :camera-label="activeLabel">
      <div
        v-if="latestWindow?.status === 'scored' && status?.state !== 'stopped'"
        class="pointer-events-none absolute right-3 bottom-3 flex items-center gap-2 rounded-lg border border-default bg-default/90 px-3 py-1.5 text-xs shadow-xs backdrop-blur-xs"
      >
        <UIcon name="i-lucide-users" class="size-3.5 text-primary" />
        <span class="text-muted">Last window:</span>
        <span class="font-semibold tabular-nums text-highlighted">
          {{ formatWindowTraffic(latestWindow) }}
        </span>
      </div>
    </CctvLiveFrame>
  </UCard>
</template>
