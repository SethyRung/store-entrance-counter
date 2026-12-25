<script setup lang="ts">
const props = defineProps<{
  cameraId: string;
  cameraLabel: string;
}>();

const previewActive = ref(false);
const streamKey = ref(0);
const streamLoading = ref(false);
const streamError = ref(false);
const aspectRatio = ref(16 / 9);
const previewCanvas = useTemplateRef("previewCanvas");
const visibility = useDocumentVisibility();

const previewUrl = computed(() => {
  if (!previewActive.value || !props.cameraId || visibility.value !== "visible") return "";
  return `/api/cctv/previews?cameraId=${encodeURIComponent(props.cameraId)}`;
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
      aspectRatio.value = image.naturalWidth / image.naturalHeight;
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
  previewActive.value = Boolean(props.cameraId);
  streamKey.value++;
}

function onStreamError() {
  streamLoading.value = false;
  streamError.value = true;
}

watch(() => props.cameraId, connectStream);
onMounted(connectStream);
</script>

<template>
  <div
    class="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-default bg-elevated"
  >
    <div
      v-show="previewUrl && !streamLoading && !streamError"
      class="relative max-h-full max-w-full"
      :class="aspectRatio >= 16 / 9 ? 'w-full' : 'h-full'"
      :style="{ aspectRatio }"
    >
      <canvas
        ref="previewCanvas"
        role="img"
        :aria-label="`Live preview from ${cameraLabel}`"
        class="size-full bg-default"
      />
      <slot name="overlay" :aspect-ratio="aspectRatio" />
    </div>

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
          Connect to view live frames from {{ cameraLabel }}.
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
      <div class="flex size-12 items-center justify-center rounded-full bg-warning/15 text-warning">
        <UIcon name="i-lucide-triangle-alert" class="size-6" />
      </div>
      <div class="space-y-1">
        <p class="text-sm font-medium text-highlighted">Preview stream interrupted</p>
        <p class="max-w-sm text-xs text-muted">
          Could not receive live frames from {{ cameraLabel }}. Verify FFmpeg and RTSP connectivity.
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

    <slot />
  </div>
</template>
