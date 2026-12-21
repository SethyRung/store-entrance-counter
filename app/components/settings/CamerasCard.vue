<script setup lang="ts">
import type { CameraViewSide, DoorwayGeometry } from "#shared/types/counter";
import { MAX_CAMERAS } from "#shared/utils/settings";

export interface CameraFormRow {
  key: string;
  id: string;
  label: string;
  rtspUrl: string;
  persisted: boolean;
  hasUrl: boolean;
  enabledForCounting: boolean;
  viewSide: CameraViewSide;
  doorNotes: string;
  doorGeometry: DoorwayGeometry | null;
  referenceImage: string | null;
  hasReferenceImage: boolean;
  clearReferenceImage: boolean;
}

const props = defineProps<{
  disabled?: boolean;
}>();

const emit = defineEmits<{
  calibrate: [index: number];
}>();

const cameras = defineModel<CameraFormRow[]>({ required: true });
const revealedKeys = reactive<Record<string, boolean>>({});
const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);

const canSort = computed(() => !props.disabled && cameras.value.length > 1);

const viewSideItems: { label: string; value: CameraViewSide }[] = [
  { label: "Outside (facing entrance)", value: "outside" },
  { label: "Inside (facing entrance)", value: "inside" },
  { label: "Overhead (top-down)", value: "overhead" },
];

function addCamera() {
  if (cameras.value.length >= MAX_CAMERAS) return;
  cameras.value.push({
    key: crypto.randomUUID(),
    id: "",
    label: "",
    rtspUrl: "",
    persisted: false,
    hasUrl: false,
    enabledForCounting: true,
    viewSide: "outside",
    doorNotes: "",
    doorGeometry: null,
    referenceImage: null,
    hasReferenceImage: false,
    clearReferenceImage: false,
  });
}

function removeCamera(index: number) {
  const removed = cameras.value.splice(index, 1)[0];
  if (removed) {
    delete revealedKeys[removed.key];
  }
}

function clearCalibration(cam: CameraFormRow) {
  cam.doorGeometry = null;
  cam.referenceImage = null;
  if (cam.hasReferenceImage) {
    cam.clearReferenceImage = true;
    cam.hasReferenceImage = false;
  }
}

function moveCamera(from: number, to: number) {
  if (from === to || from < 0 || to < 0) return;
  if (from >= cameras.value.length || to >= cameras.value.length) return;
  const next = [...cameras.value];
  const [moved] = next.splice(from, 1);
  if (!moved) return;
  next.splice(to, 0, moved);
  cameras.value = next;
}

function onDragStart(index: number, event: DragEvent) {
  if (!canSort.value) return;
  dragIndex.value = index;
  dropIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
    const card = (event.currentTarget as HTMLElement | null)?.closest("[data-camera-card]");
    if (card instanceof HTMLElement) {
      event.dataTransfer.setDragImage(card, 24, 24);
    }
  }
}

function onDragOver(index: number, event: DragEvent) {
  if (dragIndex.value === null || !canSort.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  dropIndex.value = index;
}

function onDrop(index: number, event: DragEvent) {
  if (!canSort.value) return;
  event.preventDefault();
  if (dragIndex.value !== null && dragIndex.value !== index) {
    moveCamera(dragIndex.value, index);
  }
  dragIndex.value = null;
  dropIndex.value = null;
}

function onDragEnd() {
  dragIndex.value = null;
  dropIndex.value = null;
}

function isCalibrated(cam: CameraFormRow): boolean {
  return Boolean(cam.doorGeometry && (cam.referenceImage || cam.hasReferenceImage));
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">
            Entrance Cameras &amp; Calibration
          </h2>
          <p class="text-xs text-muted">
            Stream credentials are encrypted with AES-256-GCM before storage in
            <code class="font-mono">app_settings</code>. All enabled angles monitor one shared
            entrance group.
          </p>
        </div>

        <UButton
          icon="i-lucide-plus"
          label="Add Camera"
          color="primary"
          size="sm"
          :disabled="disabled || cameras.length >= MAX_CAMERAS"
          @click="addCamera"
        />
      </div>
    </template>

    <UEmpty
      v-if="cameras.length === 0"
      icon="i-lucide-camera-off"
      variant="naked"
      title="No cameras configured"
      description="Add an entrance camera label and RTSP stream URL to enable live preview and walk-in counting."
    >
      <template #actions>
        <UButton
          icon="i-lucide-plus"
          label="Add Camera"
          color="primary"
          size="sm"
          :disabled="disabled"
          @click="addCamera"
        />
      </template>
    </UEmpty>

    <div v-else class="space-y-4">
      <div
        v-for="(cam, index) in cameras"
        :key="cam.key"
        data-camera-card
        class="space-y-4 rounded-lg border p-4 transition-colors"
        :class="[
          dropIndex === index && dragIndex !== null && dragIndex !== index
            ? 'border-primary ring-1 ring-primary bg-primary/5'
            : 'border-default',
          dragIndex === index ? 'opacity-60' : '',
        ]"
        @dragover="onDragOver(index, $event)"
        @drop="onDrop(index, $event)"
      >
        <div
          :draggable="canSort"
          class="flex flex-wrap items-center justify-between gap-3"
          :class="canSort ? 'cursor-grab active:cursor-grabbing' : ''"
          @dragstart="onDragStart(index, $event)"
          @dragend="onDragEnd"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UIcon
              v-if="cameras.length > 1"
              name="i-lucide-grip-vertical"
              class="size-4 shrink-0 text-muted"
            />
            <span class="text-xs font-medium uppercase tracking-wider text-muted">
              Camera {{ index + 1 }}
            </span>
            <UBadge
              :color="cam.persisted && cam.hasUrl ? 'success' : 'neutral'"
              variant="subtle"
              size="sm"
              :label="cam.persisted && cam.hasUrl ? 'Saved' : 'New'"
            />
            <UBadge
              :color="cam.enabledForCounting ? 'primary' : 'neutral'"
              variant="subtle"
              size="sm"
              :label="cam.enabledForCounting ? 'Entrance Group' : 'Preview Only'"
            />
            <UBadge
              :color="isCalibrated(cam) ? 'success' : 'warning'"
              variant="subtle"
              size="sm"
              :label="isCalibrated(cam) ? 'Calibrated' : 'Uncalibrated'"
            />
            <UBadge
              v-if="cam.persisted && cam.id"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-mono"
              :label="cam.id"
            />
          </div>

          <div class="flex items-center gap-1">
            <UButton
              v-if="cameras.length > 1"
              icon="i-lucide-arrow-up"
              color="neutral"
              variant="ghost"
              square
              :disabled="disabled || index === 0"
              @click="moveCamera(index, index - 1)"
            />
            <UButton
              v-if="cameras.length > 1"
              icon="i-lucide-arrow-down"
              color="neutral"
              variant="ghost"
              square
              :disabled="disabled || index === cameras.length - 1"
              @click="moveCamera(index, index + 1)"
            />
            <UButton
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              :disabled="disabled"
              @click="removeCamera(index)"
            />
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField
            :name="`cameras.${index}.label`"
            label="Label"
            required
            help="Display name shown on Live Monitor and passed to Gemini."
          >
            <UInput
              :id="`settings-camera-${cam.key}-label`"
              v-model="cam.label"
              placeholder="Outside Front Left"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :name="`cameras.${index}.rtspUrl`"
            label="RTSP URL"
            :required="!cam.persisted"
            :help="
              cam.persisted && cam.hasUrl
                ? 'Saved securely. Leave blank to keep; enter a new rtsp:// or rtsps:// URL to replace.'
                : 'Full rtsp:// or rtsps:// stream URL (credentials included).'
            "
          >
            <UInput
              :id="`settings-camera-${cam.key}-url`"
              v-model="cam.rtspUrl"
              :type="revealedKeys[cam.key] ? 'text' : 'password'"
              :placeholder="
                cam.persisted && cam.hasUrl
                  ? '•••••••• (unchanged)'
                  : 'rtsp://user:password@ip:554/Streaming/Channels/id'
              "
              :disabled="disabled"
              class="w-full font-mono"
            >
              <template #trailing>
                <button
                  type="button"
                  class="text-muted hover:text-default"
                  @click="revealedKeys[cam.key] = !revealedKeys[cam.key]"
                >
                  <UIcon
                    :name="revealedKeys[cam.key] ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    class="size-4"
                  />
                </button>
              </template>
            </UInput>
          </UFormField>
        </div>

        <div class="grid gap-4 border-t border-default pt-4 sm:grid-cols-2">
          <UFormField :name="`cameras.${index}.viewSide`" label="Camera angle">
            <USelect
              v-model="cam.viewSide"
              :items="viewSideItems"
              :disabled="disabled"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :name="`cameras.${index}.enabledForCounting`"
            label="Entrance counting"
            help="Include this camera's video angle in synchronized Decision windows."
          >
            <div class="flex h-9 items-center">
              <USwitch
                v-model="cam.enabledForCounting"
                :label="cam.enabledForCounting ? 'Included in entrance group' : 'Preview only'"
                :disabled="disabled"
              />
            </div>
          </UFormField>
        </div>

        <UFormField
          :name="`cameras.${index}.doorNotes`"
          label="Doorway description (sent to Gemini)"
          help="Describe where the door is and what direction means entering."
        >
          <UInput
            v-model="cam.doorNotes"
            placeholder="e.g. Glass door center-right; walking toward the counter = entering"
            :disabled="disabled"
            class="w-full"
          />
        </UFormField>

        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-default bg-muted/20 p-3"
        >
          <div class="flex items-center gap-3">
            <img
              v-if="cam.referenceImage"
              :src="cam.referenceImage"
              :alt="`Doorway reference for ${cam.label || 'camera'}`"
              class="h-14 w-24 shrink-0 rounded border border-default object-cover"
            />
            <div
              v-else
              class="flex h-14 w-24 shrink-0 items-center justify-center rounded border border-dashed border-default bg-default text-muted"
            >
              <UIcon name="i-lucide-scan" class="size-5" />
            </div>

            <div class="text-xs">
              <p class="font-medium text-highlighted">
                {{
                  isCalibrated(cam)
                    ? "Doorway box & IN arrow calibrated"
                    : "Doorway overlay not calibrated"
                }}
              </p>
              <p class="text-muted">
                {{
                  cam.doorGeometry
                    ? `Box (${cam.doorGeometry.box.x.toFixed(2)}, ${cam.doorGeometry.box.y.toFixed(2)}) · Arrow to (${cam.doorGeometry.arrow.toX.toFixed(2)}, ${cam.doorGeometry.arrow.toY.toFixed(2)})`
                    : "Mark the door box and IN direction on a snapshot for reference + video overlay."
                }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-crosshair"
              :label="isCalibrated(cam) ? 'Recalibrate' : 'Calibrate Doorway'"
              color="primary"
              variant="outline"
              size="xs"
              :disabled="disabled"
              @click="emit('calibrate', index)"
            />
            <UButton
              v-if="cam.doorGeometry || cam.referenceImage || cam.hasReferenceImage"
              icon="i-lucide-x"
              label="Clear"
              color="neutral"
              variant="ghost"
              size="xs"
              :disabled="disabled"
              @click="clearCalibration(cam)"
            />
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>
