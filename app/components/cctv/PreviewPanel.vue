<script setup lang="ts">
import type {
  CctvPreviewFrameEvent,
  CctvPreviewStatusEvent,
  CctvStatus,
} from "#shared/types/counter";
import { MAX_ENTRANCE_WINDOW_COUNT } from "#shared/utils/settings";

const props = defineProps<{
  status: CctvStatus | null;
  selectedCameraId: string;
}>();

const emit = defineEmits<{
  "update:selectedCameraId": [value: string];
}>();

const previewActive = ref(false);
const streamKey = ref(0);
const streamLoading = ref(false);
const streamError = ref(false);
const previewCanvas = useTemplateRef("previewCanvas");
const visibility = useDocumentVisibility();

const cameras = computed(() => props.status?.cameras ?? []);
const cameraItems = computed(() =>
  cameras.value.map((cam) => ({ label: cam.label, value: cam.id })),
);
const activeCamera = computed(() => cameras.value.find((cam) => cam.id === props.selectedCameraId));
const activeLabel = computed(() => activeCamera.value?.label ?? props.selectedCameraId);
const latestWindow = computed(() => props.status?.latestWindow ?? null);

const previewUrl = computed(() => {
  if (!previewActive.value || !activeCamera.value || visibility.value !== "visible") return "";
  return `/api/cctv/previews?cameraId=${encodeURIComponent(activeCamera.value.id)}`;
});

watch([previewUrl, streamKey], ([url], _, onCleanup) => {
  streamError.value = false;
  streamLoading.value = Boolean(url);
  if (!url) return;

  const source = new EventSource(url);
  let active = true;
  let decoding = false;
  source.addEventListener("frame", async (event: MessageEvent<string>) => {
    if (!active || decoding) return;
    decoding = true;
    try {
      const frame = JSON.parse(event.data) as CctvPreviewFrameEvent;
      const image = new Image();
      image.src = `data:${frame.mimeType};base64,${frame.data}`;
      await image.decode();
      const canvas = previewCanvas.value;
      if (!active || !canvas) return;
      const context = canvas.getContext("2d");
      if (!context) {
        onStreamError();
        return;
      }
      if (canvas.width !== image.naturalWidth) canvas.width = image.naturalWidth;
      if (canvas.height !== image.naturalHeight) canvas.height = image.naturalHeight;
      context.drawImage(image, 0, 0);
      streamLoading.value = false;
      streamError.value = false;
    } catch {
      if (active && streamLoading.value) onStreamError();
    } finally {
      decoding = false;
    }
  });
  source.addEventListener("status", (event: MessageEvent<string>) => {
    const { status } = JSON.parse(event.data) as CctvPreviewStatusEvent;
    if (status === "retrying") onStreamError();
  });
  source.addEventListener("error", onStreamError);
  onCleanup(() => {
    active = false;
    source.close();
  });
});

function connectStream() {
  previewActive.value = Boolean(props.selectedCameraId);
  streamKey.value++;
}

function onStreamError() {
  streamLoading.value = false;
  streamError.value = true;
}

watch(() => props.selectedCameraId, connectStream);
onMounted(connectStream);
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

          <UButton
            v-if="cameras.length > 0 && !previewActive"
            icon="i-lucide-play"
            label="Connect"
            color="primary"
            @click="connectStream"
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

    <div
      v-else
      class="relative aspect-video w-full overflow-hidden rounded-lg border border-default bg-elevated"
    >
      <canvas
        v-show="previewUrl && !streamLoading && !streamError"
        ref="previewCanvas"
        role="img"
        :aria-label="`Live preview from camera ${selectedCameraId}`"
        class="h-full w-full object-contain bg-default"
      />

      <div
        v-if="!previewActive"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <div class="flex size-12 items-center justify-center rounded-full bg-muted text-muted">
          <UIcon name="i-lucide-cctv" class="size-6" />
        </div>
        <div class="space-y-1">
          <p class="text-sm font-medium text-highlighted">Preview stream disconnected</p>
          <p class="max-w-sm text-xs text-muted">
            Connect to view live frames from {{ activeLabel }}.
          </p>
        </div>
        <UButton
          icon="i-lucide-play"
          label="Connect preview"
          size="sm"
          color="primary"
          @click="connectStream"
        />
      </div>

      <div
        v-else-if="streamError"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-default/90 p-6 text-center"
      >
        <div
          class="flex size-12 items-center justify-center rounded-full bg-warning/15 text-warning"
        >
          <UIcon name="i-lucide-triangle-alert" class="size-6" />
        </div>
        <div class="space-y-1">
          <p class="text-sm font-medium text-highlighted">Preview stream interrupted</p>
          <p class="max-w-sm text-xs text-muted">
            Could not receive live frames from {{ activeLabel }}. Verify FFmpeg and RTSP
            connectivity.
          </p>
        </div>
        <UButton
          icon="i-lucide-refresh-cw"
          label="Retry stream"
          size="sm"
          color="neutral"
          variant="outline"
          @click="connectStream"
        />
      </div>

      <div
        v-else-if="streamLoading"
        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-default/75"
      >
        <span class="inline-flex items-center gap-2 text-sm text-muted">
          <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin text-primary" />
          Connecting to camera stream…
        </span>
      </div>

      <div
        v-if="latestWindow?.status === 'scored' && status?.state !== 'stopped'"
        class="pointer-events-none absolute right-3 bottom-3 flex items-center gap-2 rounded-lg border border-default bg-default/90 px-3 py-1.5 text-xs shadow-xs backdrop-blur-xs"
      >
        <UIcon name="i-lucide-users" class="size-3.5 text-primary" />
        <span class="text-muted">Last window:</span>
        <span class="font-semibold tabular-nums text-highlighted">
          {{
            latestWindow.overLimit
              ? `>${MAX_ENTRANCE_WINDOW_COUNT}`
              : `+${latestWindow.entryCount ?? 0}`
          }}
        </span>
      </div>
    </div>
  </UCard>
</template>
