<script setup lang="ts">
import type { CountMode, ImageAnalysisEntry, PeopleCountResult } from "#shared/types/counter";
import { isSuccessResponse, type ApiResponse } from "#shared/types/response";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ACCEPT_TYPES =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif,image/bmp,image/tiff,image/svg+xml";

const emit = defineEmits<{
  completed: [entry: ImageAnalysisEntry];
}>();

const toast = useToast();
const selectedFile = ref<File | null>(null);
const detectedMime = ref<string | null>(null);
const validationError = ref("");
const previewUrl = ref<string | null>(null);
const analyzing = ref(false);

function revokePreview() {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = null;
  }
}

function clearSelection() {
  revokePreview();
  selectedFile.value = null;
  detectedMime.value = null;
  validationError.value = "";
}

function onSelectFile(file: File | null | undefined) {
  revokePreview();
  validationError.value = "";
  detectedMime.value = null;

  if (!file) {
    selectedFile.value = null;
    return;
  }

  if (file.size > MAX_IMAGE_BYTES) {
    selectedFile.value = null;
    validationError.value = `File is ${formatBytes(file.size)}. Maximum image size is 8 MiB.`;
    return;
  }

  const mimeType = inferImageMimeType(file);
  if (!mimeType) {
    selectedFile.value = null;
    validationError.value =
      "Unsupported file format. Send JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, or SVG.";
    return;
  }

  selectedFile.value = file;
  detectedMime.value = mimeType;
  previewUrl.value = URL.createObjectURL(file);
}

async function analyzeImage() {
  const file = selectedFile.value;
  const mimeType = detectedMime.value;
  if (!file || !mimeType || analyzing.value) return;

  analyzing.value = true;
  validationError.value = "";

  try {
    const response = await $fetch.raw<ApiResponse<PeopleCountResult>>("/api/decisions/count", {
      method: "POST",
      body: file,
      headers: {
        "Content-Type": mimeType,
      },
    });

    const headerMode = response.headers.get("x-count-mode")?.toLowerCase();
    const mode: CountMode | null =
      headerMode === "mock" || headerMode === "live" ? headerMode : null;
    const payload = response._data;

    if (!payload || !isSuccessResponse(payload)) {
      const errorMessage = payload?.status.message || "Image analysis failed.";
      emit("completed", {
        id: crypto.randomUUID(),
        fileName: file.name,
        mimeType,
        bytes: file.size,
        mode,
        result: null,
        errorMessage,
        analyzedAt: new Date().toISOString(),
      });
      toast.add({
        title: "Analysis failed",
        description: errorMessage,
        color: "error",
        icon: "i-lucide-circle-alert",
      });
      return;
    }

    emit("completed", {
      id: crypto.randomUUID(),
      fileName: file.name,
      mimeType,
      bytes: file.size,
      mode,
      result: payload.data,
      analyzedAt: new Date().toISOString(),
    });
    toast.add({
      title: payload.data.overLimit ? "Count: >100 people" : `Count: ${payload.data.count} people`,
      description: `${file.name}${mode ? ` · ${mode} mode` : ""}`,
      color: "success",
      icon: "i-lucide-check",
    });
  } catch (err) {
    const parsed = extractApiError(err, "Could not analyze image.");
    emit("completed", {
      id: crypto.randomUUID(),
      fileName: file.name,
      mimeType,
      bytes: file.size,
      mode: null,
      result: null,
      errorMessage: parsed.message,
      safetyDetails: parsed.details,
      analyzedAt: new Date().toISOString(),
    });
    toast.add({
      title: parsed.details ? "Image blocked by safety filter" : "Analysis failed",
      description: parsed.details?.message ?? parsed.message,
      color: parsed.details ? "warning" : "error",
      icon: "i-lucide-triangle-alert",
    });
  } finally {
    analyzing.value = false;
  }
}

onBeforeUnmount(revokePreview);
</script>

<template>
  <UCard class="flex h-full flex-col" :ui="{ body: 'flex flex-1 flex-col' }">
    <template #header>
      <div>
        <h2 class="text-base font-semibold text-highlighted">Upload Entrance Snapshot</h2>
        <p class="text-xs text-muted">
          Uploads raw binary image data to <code class="font-mono">POST /api/decisions/count</code>
          (max 8 MiB).
        </p>
      </div>
    </template>

    <div class="flex flex-1 flex-col gap-4">
      <UFileUpload
        :model-value="selectedFile"
        icon="i-lucide-image-up"
        label="Drop an entrance photo here or click to browse"
        description="JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, SVG · up to 8 MiB"
        :accept="ACCEPT_TYPES"
        :preview="false"
        :disabled="analyzing"
        :class="selectedFile ? 'min-h-32 w-full' : 'min-h-56 w-full flex-1'"
        @update:model-value="onSelectFile"
      />

      <UAlert
        v-if="validationError"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="validationError"
      />

      <div
        v-if="selectedFile && previewUrl"
        class="space-y-4 rounded-lg border border-default bg-muted/20 p-4"
      >
        <div
          class="aspect-video w-full overflow-hidden rounded-lg border border-default bg-default"
        >
          <img :src="previewUrl" :alt="selectedFile.name" class="h-full w-full object-contain" />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="truncate text-sm font-medium text-highlighted" :title="selectedFile.name">
              {{ selectedFile.name }}
            </span>
            <UBadge v-if="detectedMime" color="neutral" variant="subtle" :label="detectedMime" />
            <UBadge color="neutral" variant="outline" :label="formatBytes(selectedFile.size)" />
          </div>

          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-x"
              label="Clear"
              color="neutral"
              variant="ghost"
              size="sm"
              :disabled="analyzing"
              @click="clearSelection"
            />
            <UButton
              icon="i-lucide-scan-eye"
              label="Analyze Image"
              color="primary"
              size="sm"
              :loading="analyzing"
              @click="analyzeImage"
            />
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>
