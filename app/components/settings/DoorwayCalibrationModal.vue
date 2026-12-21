<script setup lang="ts">
import type { DoorwayArrow, DoorwayBox, DoorwayGeometry } from "#shared/types/counter";
import { DOORWAY_OVERLAY_COLORS, computeDoorwayOverlayLayout } from "#shared/utils/doorway-overlay";

const props = defineProps<{
  cameraId: string;
  cameraLabel: string;
  persisted: boolean;
  initialGeometry: DoorwayGeometry | null;
  initialReferenceImage: string | null;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  apply: [payload: { doorGeometry: DoorwayGeometry; referenceImage: string }];
}>();

type DrawTool = "box" | "arrow";

const canvasRef = useTemplateRef<HTMLCanvasElement>("canvasRef");
const fileInputRef = useTemplateRef<HTMLInputElement>("fileInputRef");

const activeTool = ref<DrawTool>("box");
const loadingSnapshot = ref(false);
const snapshotError = ref("");
const imageLoaded = ref(false);
const isCleanSource = ref(false);
const box = ref<DoorwayBox | null>(null);
const arrow = ref<DoorwayArrow | null>(null);

let loadedImage: HTMLImageElement | null = null;
let dragStart: { x: number; y: number } | null = null;
let objectUrl: string | null = null;
let snapshotAbort: AbortController | null = null;

const canApply = computed(() =>
  Boolean(isCleanSource.value && imageLoaded.value && box.value && arrow.value),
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

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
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
    if (props.initialReferenceImage) {
      isCleanSource.value = false;
      await useSourceImage(props.initialReferenceImage);
      snapshotError.value =
        "Showing saved annotated reference (read-only). Save the camera or upload a sample frame to recalibrate.";
    } else {
      snapshotError.value =
        "Save this camera first to fetch a live snapshot, or upload a sample frame below.";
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
    if (props.initialReferenceImage) {
      isCleanSource.value = false;
      await useSourceImage(props.initialReferenceImage);
      snapshotError.value =
        "Live snapshot unavailable; showing saved annotated reference (read-only). Click Refresh Snapshot or Upload Frame to recalibrate.";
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
    loadedImage = await loadImageSrc(src);
    imageLoaded.value = true;
    await nextTick();
    drawCanvas();
  } catch {
    imageLoaded.value = false;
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

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentBox: DoorwayBox | null,
  currentArrow: DoorwayArrow | null,
) {
  const layout = computeDoorwayOverlayLayout(width, height, {
    box: currentBox ?? { x: 0, y: 0, width: 0.01, height: 0.01 },
    arrow: currentArrow ?? { fromX: 0, fromY: 0, toX: 0, toY: 0 },
  });
  const { fontSize, strokeWidth } = layout;

  if (currentBox) {
    const { x, y, width: w, height: h } = layout.box;
    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.boxFill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = DOORWAY_OVERLAY_COLORS.boxStroke;
    ctx.lineWidth = strokeWidth;
    ctx.strokeRect(x, y, w, h);

    const tag = "DOOR";
    ctx.font = `700 ${fontSize}px sans-serif`;
    const tagW = ctx.measureText(tag).width + 12;
    const tagH = fontSize + 6;
    const tagY = Math.max(0, y - tagH - 2);
    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.tagBg;
    ctx.fillRect(x, tagY, tagW, tagH);
    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.tagText;
    ctx.fillText(tag, x + 6, tagY + fontSize);
  }

  if (currentArrow && layout.arrow.hasArrow) {
    const { x1, y1, shaftEndX, shaftEndY, headPoints, midX, midY } = layout.arrow;
    const [p0, p1, p2] = headPoints;

    ctx.strokeStyle = DOORWAY_OVERLAY_COLORS.arrow;
    ctx.lineWidth = strokeWidth + 1;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.stroke();

    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.arrow;
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();
    ctx.fill();

    ctx.font = `700 ${fontSize}px sans-serif`;
    const labelW = ctx.measureText("IN").width + 10;
    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.inBg;
    ctx.fillRect(midX - labelW / 2, midY - fontSize - 4, labelW, fontSize + 4);
    ctx.fillStyle = DOORWAY_OVERLAY_COLORS.inText;
    ctx.textAlign = "center";
    ctx.fillText("IN", midX, midY - 6);
    ctx.textAlign = "left";
  }
}

function drawCanvas() {
  const canvas = canvasRef.value;
  if (!canvas || !loadedImage) return;
  const maxWidth = 768;
  const scale = loadedImage.naturalWidth > maxWidth ? maxWidth / loadedImage.naturalWidth : 1;
  canvas.width = Math.max(2, Math.round(loadedImage.naturalWidth * scale));
  canvas.height = Math.max(2, Math.round(loadedImage.naturalHeight * scale));

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(loadedImage, 0, 0, canvas.width, canvas.height);
  if (isCleanSource.value) {
    drawOverlay(ctx, canvas.width, canvas.height, box.value, arrow.value);
  }
}

function pointerCoords(event: PointerEvent) {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: clamp01((event.clientX - rect.left) / rect.width),
    y: clamp01((event.clientY - rect.top) / rect.height),
  };
}

function onPointerDown(event: PointerEvent) {
  if (!isCleanSource.value || !imageLoaded.value) return;
  const coords = pointerCoords(event);
  if (!coords) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragStart = coords;
}

function onPointerMove(event: PointerEvent) {
  if (!dragStart || !isCleanSource.value) return;
  const current = pointerCoords(event);
  if (!current) return;

  if (activeTool.value === "box") {
    const x = Math.min(dragStart.x, current.x);
    const y = Math.min(dragStart.y, current.y);
    const width = Math.abs(current.x - dragStart.x);
    const height = Math.abs(current.y - dragStart.y);
    box.value = { x, y, width: Math.max(0.01, width), height: Math.max(0.01, height) };
  } else {
    arrow.value = {
      fromX: dragStart.x,
      fromY: dragStart.y,
      toX: current.x,
      toY: current.y,
    };
  }
  drawCanvas();
}

function onPointerUp(event: PointerEvent) {
  if (!dragStart) return;
  dragStart = null;
  if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) {
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  }
  if (!isCleanSource.value) return;
  if (
    activeTool.value === "box" &&
    box.value &&
    (box.value.width < 0.03 || box.value.height < 0.03)
  ) {
    box.value = null;
  } else if (
    activeTool.value === "arrow" &&
    arrow.value &&
    Math.hypot(arrow.value.toX - arrow.value.fromX, arrow.value.toY - arrow.value.fromY) < 0.03
  ) {
    arrow.value = null;
  } else if (activeTool.value === "box" && box.value && !arrow.value) {
    activeTool.value = "arrow";
  }
  drawCanvas();
}

function clearShapes() {
  if (!isCleanSource.value) return;
  box.value = null;
  arrow.value = null;
  activeTool.value = "box";
  drawCanvas();
}

function applyCalibration() {
  if (!loadedImage || !isCleanSource.value || !box.value || !arrow.value) return;

  const targetWidth = Math.min(640, loadedImage.naturalWidth || 640);
  const ratio = loadedImage.naturalHeight / (loadedImage.naturalWidth || 1);
  const targetHeight = Math.max(2, Math.round(targetWidth * ratio));

  const offscreen = document.createElement("canvas");
  offscreen.width = targetWidth;
  offscreen.height = targetHeight;
  const ctx = offscreen.getContext("2d");
  if (!ctx) return;

  ctx.drawImage(loadedImage, 0, 0, targetWidth, targetHeight);
  drawOverlay(ctx, targetWidth, targetHeight, box.value, arrow.value);

  const referenceImage = offscreen.toDataURL("image/jpeg", 0.82);
  emit("apply", {
    doorGeometry: { box: box.value, arrow: arrow.value },
    referenceImage,
  });
  open.value = false;
}

watch(canvasRef, (el) => {
  if (el && loadedImage) {
    drawCanvas();
  }
});

watch([open, () => props.cameraId], ([isOpen]) => {
  abortSnapshotFetch();
  loadingSnapshot.value = false;
  dragStart = null;
  loadedImage = null;
  imageLoaded.value = false;
  isCleanSource.value = false;
  revokeObjectUrl();

  if (!isOpen) return;
  snapshotError.value = "";
  box.value = props.initialGeometry ? { ...props.initialGeometry.box } : null;
  arrow.value = props.initialGeometry ? { ...props.initialGeometry.arrow } : null;
  activeTool.value = box.value && !arrow.value ? "arrow" : "box";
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
    :title="`Calibrate Doorway — ${cameraLabel || 'Camera'}`"
    :ui="{ content: 'sm:max-w-3xl', footer: 'justify-end' }"
  >
    <template #body>
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              icon="i-lucide-square-dashed"
              label="1. Draw Doorway Box"
              :color="activeTool === 'box' ? 'primary' : 'neutral'"
              :variant="activeTool === 'box' ? 'solid' : 'outline'"
              size="xs"
              :disabled="!isCleanSource"
              @click="activeTool = 'box'"
            />
            <UButton
              icon="i-lucide-arrow-up-right"
              label="2. Draw IN Arrow"
              :color="activeTool === 'arrow' ? 'primary' : 'neutral'"
              :variant="activeTool === 'arrow' ? 'solid' : 'outline'"
              size="xs"
              :disabled="!isCleanSource"
              @click="activeTool = 'arrow'"
            />
            <UButton
              icon="i-lucide-eraser"
              label="Clear"
              color="neutral"
              variant="ghost"
              size="xs"
              :disabled="!isCleanSource || (!box && !arrow)"
              @click="clearShapes"
            />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-if="persisted"
              icon="i-lucide-refresh-cw"
              label="Refresh Snapshot"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="loadingSnapshot"
              @click="fetchLiveSnapshot"
            />
            <UButton
              icon="i-lucide-upload"
              label="Upload Frame"
              color="neutral"
              variant="outline"
              size="xs"
              @click="fileInputRef?.click()"
            />
            <input
              ref="fileInputRef"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              class="hidden"
              @change="onUploadSample"
            />
          </div>
        </div>

        <UAlert
          v-if="snapshotError"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :description="snapshotError"
        />

        <div
          class="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-default bg-muted/30"
        >
          <div v-if="loadingSnapshot" class="flex items-center gap-2 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin text-primary" />
            <span>Capturing camera snapshot…</span>
          </div>

          <canvas
            v-else-if="imageLoaded"
            ref="canvasRef"
            class="max-h-full max-w-full touch-none"
            :class="isCleanSource ? 'cursor-crosshair' : 'cursor-not-allowed'"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
          />

          <div v-else class="p-6 text-center text-xs text-muted">
            No camera frame loaded yet. Refresh snapshot or upload a sample frame to mark the
            doorway.
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3 text-xs text-muted">
          <UBadge
            :color="box ? 'success' : 'neutral'"
            variant="subtle"
            :label="box ? 'Doorway box set' : 'Doorway box missing'"
          />
          <UBadge
            :color="arrow ? 'success' : 'neutral'"
            variant="subtle"
            :label="arrow ? 'IN arrow set' : 'IN arrow missing'"
          />
          <span>
            Drag on the frame to mark the doorway threshold, then drag an arrow pointing INTO the
            store.
          </span>
        </div>
      </div>
    </template>

    <template #footer="{ close }">
      <UButton label="Cancel" color="neutral" variant="ghost" @click="close" />
      <UButton
        icon="i-lucide-check"
        label="Apply Calibration"
        color="primary"
        :disabled="!canApply"
        @click="applyCalibration"
      />
    </template>
  </UModal>
</template>
