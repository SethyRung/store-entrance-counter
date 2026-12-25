<script setup lang="ts">
const props = defineProps<{
  title: string;
  applyLabel: string;
  cameraId: string;
  /** Live snapshots are available only for saved cameras. */
  persisted: boolean;
  layers: readonly [FrameShapeLayer, ...FrameShapeLayer[]];
  initialDrawing: FrameDrawing;
  /** Previously applied image, shown read-only when no live snapshot is available. */
  fallbackImage: string | null;
  layersLabel?: string;
  /** Why the caller can't accept the drawing yet. */
  applyBlocker?: string;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  /** `image` is a JPEG data URL of the frame with the shapes drawn on it. */
  apply: [payload: { drawing: FrameDrawing; image: string }];
}>();

const fileInputRef = useTemplateRef<HTMLInputElement>("fileInputRef");

const loadingSnapshot = ref(false);
const snapshotError = ref("");
const imageSrc = ref("");
const aspectRatio = ref(16 / 9);
const isCleanSource = ref(false);
const drawing = shallowRef<FrameDrawing>({});
const drafting = ref(false);

let loadedImage: HTMLImageElement | null = null;
let objectUrl: string | null = null;
let snapshotAbort: AbortController | null = null;

const hasEditableImage = computed(
  () => isCleanSource.value && Boolean(imageSrc.value) && !loadingSnapshot.value,
);
const applyBlocker = computed(() => {
  if (!hasEditableImage.value) return "Load a camera picture to continue.";
  if (drafting.value) return "Finish the polygon to continue.";
  return props.applyBlocker ?? "";
});
const canApply = computed(
  () => !applyBlocker.value && props.layers.every((layer) => drawing.value[layer.id]),
);

function revokeObjectUrl() {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
}

function abortSnapshotFetch() {
  if (snapshotAbort) {
    snapshotAbort.abort();
    snapshotAbort = null;
  }
}

function loadImageSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode snapshot image."));
    img.src = src;
  });
}

async function fetchLiveSnapshot() {
  abortSnapshotFetch();

  if (!props.persisted || !props.cameraId) {
    if (props.fallbackImage) {
      isCleanSource.value = false;
      await useSourceImage(props.fallbackImage);
      snapshotError.value =
        "Showing saved annotated reference (read-only). Save the camera or upload a sample frame to edit.";
    } else {
      snapshotError.value =
        "Save this camera first to fetch a live snapshot, or upload a sample frame.";
    }
    return;
  }

  const controller = new AbortController();
  snapshotAbort = controller;
  loadingSnapshot.value = true;
  snapshotError.value = "";
  try {
    const blob = await $fetch<Blob>("/api/cctv/snapshot", {
      query: { cameraId: props.cameraId },
      responseType: "blob",
      signal: controller.signal,
    });
    if (snapshotAbort !== controller || controller.signal.aborted) return;
    revokeObjectUrl();
    objectUrl = URL.createObjectURL(blob);
    isCleanSource.value = true;
    loadingSnapshot.value = false;
    await useSourceImage(objectUrl);
  } catch (err) {
    if (snapshotAbort !== controller || controller.signal.aborted) return;
    loadingSnapshot.value = false;
    if (props.fallbackImage) {
      isCleanSource.value = false;
      await useSourceImage(props.fallbackImage);
      snapshotError.value =
        "Live snapshot unavailable; showing saved annotated reference (read-only). Click Refresh Snapshot or Upload Frame to edit.";
    } else {
      snapshotError.value = extractApiError(
        err,
        "Could not fetch a live snapshot. Verify the camera is reachable or upload a sample frame.",
      ).message;
    }
  } finally {
    if (snapshotAbort === controller) {
      snapshotAbort = null;
      loadingSnapshot.value = false;
    }
  }
}

async function useSourceImage(src: string) {
  try {
    const image = await loadImageSrc(src);
    loadedImage = image;
    aspectRatio.value = image.naturalWidth / image.naturalHeight;
    imageSrc.value = src;
  } catch {
    imageSrc.value = "";
    snapshotError.value = "Could not load frame image.";
  }
}

function onUploadSample(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  abortSnapshotFetch();
  loadingSnapshot.value = false;
  revokeObjectUrl();
  objectUrl = URL.createObjectURL(file);
  isCleanSource.value = true;
  snapshotError.value = "";
  void useSourceImage(objectUrl);
}

function applyDrawing() {
  if (!loadedImage || !canApply.value) return;

  const width = Math.min(640, loadedImage.naturalWidth || 640);
  const height = Math.max(2, Math.round(width / aspectRatio.value));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.drawImage(loadedImage, 0, 0, width, height);
  drawFrameShapes(ctx, width, height, props.layers, drawing.value);
  emit("apply", { drawing: drawing.value, image: canvas.toDataURL("image/jpeg", 0.82) });
  open.value = false;
}

watch([open, () => props.cameraId], ([isOpen]) => {
  abortSnapshotFetch();
  loadingSnapshot.value = false;
  loadedImage = null;
  imageSrc.value = "";
  isCleanSource.value = false;
  revokeObjectUrl();

  if (!isOpen) return;
  snapshotError.value = "";
  drawing.value = props.initialDrawing;
  void fetchLiveSnapshot();
});

onBeforeUnmount(() => {
  abortSnapshotFetch();
  revokeObjectUrl();
});
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :ui="{ content: 'sm:max-w-6xl', footer: 'justify-end' }"
  >
    <template #body>
      <FrameShapeEditor
        v-model="drawing"
        v-model:drafting="drafting"
        :layers="layers"
        :aspect-ratio="imageSrc && !loadingSnapshot ? aspectRatio : null"
        :disabled="!isCleanSource"
        :show-shapes="isCleanSource"
        :layers-label="layersLabel"
      >
        <template v-if="$slots['layer-name']" #layer-name="slotProps">
          <slot name="layer-name" v-bind="slotProps" />
        </template>
        <template v-if="$slots['layer-action']" #layer-action="slotProps">
          <slot name="layer-action" v-bind="slotProps" />
        </template>
        <template v-if="$slots['layers-footer']" #layers-footer="slotProps">
          <slot name="layers-footer" v-bind="slotProps" />
        </template>

        <template #actions>
          <UButton
            v-if="persisted"
            icon="i-lucide-refresh-cw"
            label="Refresh Snapshot"
            color="neutral"
            variant="ghost"
            size="sm"
            :loading="loadingSnapshot"
            @click="fetchLiveSnapshot"
          />
          <UButton
            icon="i-lucide-upload"
            label="Upload Frame"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="fileInputRef?.click()"
          />
          <input
            ref="fileInputRef"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            class="hidden"
            @change="onUploadSample"
          />
        </template>

        <template #notice>
          <UAlert
            v-if="snapshotError"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :description="snapshotError"
          />
        </template>

        <img :src="imageSrc" alt="Camera frame" draggable="false" />

        <template #placeholder>
          <div v-if="loadingSnapshot" class="flex items-center gap-2 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin text-primary" />
            <span>Capturing camera snapshot…</span>
          </div>
          <div v-else class="p-6 text-center text-xs text-muted">
            No camera frame loaded yet. Refresh snapshot or upload a sample frame to start drawing.
          </div>
        </template>
      </FrameShapeEditor>
    </template>

    <template #footer="{ close }">
      <p class="min-w-0 flex-1 truncate text-xs text-muted" role="status">{{ applyBlocker }}</p>
      <UButton label="Cancel" color="neutral" variant="ghost" @click="close" />
      <UButton
        icon="i-lucide-check"
        :label="applyLabel"
        color="primary"
        :disabled="!canApply"
        @click="applyDrawing"
      />
    </template>
  </UModal>
</template>
