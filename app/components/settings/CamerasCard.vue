<script setup lang="ts">
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";
import type { FrameArea } from "#shared/types/frame-shape";
import type { TableZone } from "#shared/types/tables";

export interface CameraFormRow {
  key: string;
  id: string;
  label: string;
  rtspUrl: string;
  globalChannel?: number;
  useGlobalChannel?: number;
  persisted: boolean;
  hasUrl: boolean;
  viewSide: CameraViewSide;
  doorNotes: string;
  doorGeometry: DoorwayGeometry | null;
  referenceImage: string | null;
  hasReferenceImage: boolean;
  clearReferenceImage: boolean;
  tableZones: TableZone[];
  tableReferenceImage: string | null;
  counterArea: FrameArea | null;
  counterReferenceImage: string | null;
}

const props = defineProps<{
  disabled?: boolean;
  hasGlobalRtsp: boolean;
}>();

const emit = defineEmits<{
  calibrate: [index: number];
  setUpTables: [index: number];
  setUpCounter: [index: number];
}>();

const cameras = defineModel<CameraFormRow[]>({ required: true });
const globalRtsp = defineModel<RtspConnection>("globalRtsp");
const globalSetupOpen = ref(false);
const revealedKeys = reactive<Record<string, boolean>>({});
const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);
const resetCamera = ref<CameraFormRow>();
const resetOpen = ref(false);
const resetFormId = useId();
const resetSchema = z.object({ channel: rtspChannelSchema });
const resetState = reactive<Partial<z.input<typeof resetSchema>>>({});

const availableSlots = computed(() => MAX_CAMERAS - cameras.value.length);
const canSort = computed(() => !props.disabled && cameras.value.length > 1);

const viewSideItems: { label: string; value: CameraViewSide }[] = [
  { label: "Outside (facing entrance)", value: "outside" },
  { label: "Inside (facing entrance)", value: "inside" },
  { label: "Overhead (top-down)", value: "overhead" },
];

function newCamera(channel?: number): CameraFormRow {
  return {
    key: crypto.randomUUID(),
    id: "",
    label: channel === undefined ? "" : `Camera ${channel}`,
    rtspUrl: "",
    useGlobalChannel: channel,
    persisted: false,
    hasUrl: false,
    ...defaultCameraMetadata(),
    hasReferenceImage: false,
    clearReferenceImage: false,
  };
}

function addCamera() {
  if (availableSlots.value > 0) cameras.value.push(newCamera());
}

function configureGlobalRtsp(connection?: RtspConnection, range?: { first: number; last: number }) {
  if (range) {
    const count = range.last - range.first + 1;
    if (count > availableSlots.value) return;
    cameras.value.push(
      ...Array.from({ length: count }, (_, index) => newCamera(range.first + index)),
    );
  }
  globalRtsp.value = connection;
}

function openReset(cam: CameraFormRow) {
  if (!props.hasGlobalRtsp && !globalRtsp.value) {
    globalSetupOpen.value = true;
    return;
  }
  resetCamera.value = cam;
  resetState.channel = cam.useGlobalChannel ?? cam.globalChannel;
  resetOpen.value = true;
}

function resetToGlobal({ data }: FormSubmitEvent<z.output<typeof resetSchema>>) {
  const cam = resetCamera.value;
  if (!cam) return;
  cam.rtspUrl = "";
  cam.useGlobalChannel = data.channel;
  revealedKeys[cam.key] = false;
  resetOpen.value = false;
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

function clearTables(cam: CameraFormRow) {
  cam.tableZones = [];
  cam.tableReferenceImage = null;
}

function clearCounter(cam: CameraFormRow) {
  cam.counterArea = null;
  cam.counterReferenceImage = null;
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
</script>

<template>
  <UCard :ui="{ footer: 'flex justify-center' }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Cameras</h2>
          <p class="text-xs text-muted">
            Stream credentials are encrypted with AES-256-GCM before storage in
            <code class="font-mono">app_settings</code>. Cameras with a doorway marked count one
            shared entrance.
          </p>
        </div>

        <SettingsGlobalRtspSetup
          v-model:open="globalSetupOpen"
          :available-slots="availableSlots"
          :has-saved="hasGlobalRtsp"
          :staged-connection="globalRtsp"
          :disabled="disabled"
          @configure="configureGlobalRtsp"
        />
      </div>
    </template>

    <UEmpty
      v-if="cameras.length === 0"
      icon="i-lucide-camera-off"
      variant="naked"
      title="No cameras configured"
      description="Use Global RTSP Setup to generate cameras by channel, or add a camera individually."
    />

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
              v-if="cam.doorGeometry"
              color="primary"
              variant="subtle"
              size="sm"
              label="Entrance"
            />
            <UBadge
              v-if="cam.tableZones.length"
              color="info"
              variant="subtle"
              size="sm"
              label="Table Diary"
            />
            <UBadge
              v-if="cam.counterArea"
              color="warning"
              variant="subtle"
              size="sm"
              label="Orders"
            />
            <UBadge
              v-if="!cam.doorGeometry && !cam.tableZones.length && !cam.counterArea"
              color="neutral"
              variant="subtle"
              size="sm"
              label="Preview Only"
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
            :required="!cam.persisted && cam.useGlobalChannel === undefined"
            :help="
              cam.useGlobalChannel !== undefined
                ? `Save Settings to use global RTSP for channel ${cam.useGlobalChannel}.`
                : cam.persisted && cam.hasUrl
                  ? 'Saved securely. Leave blank to keep; enter a new rtsp:// or rtsps:// URL to replace.'
                  : 'Full rtsp:// or rtsps:// stream URL (credentials included).'
            "
          >
            <template #hint>
              <UButton
                type="button"
                label="Reset to Global"
                variant="link"
                size="xs"
                :disabled="disabled"
                @click="openReset(cam)"
              />
            </template>
            <UInput
              :id="`settings-camera-${cam.key}-url`"
              v-model="cam.rtspUrl"
              :type="revealedKeys[cam.key] ? 'text' : 'password'"
              :placeholder="
                cam.useGlobalChannel !== undefined
                  ? `Global RTSP · Channel ${cam.useGlobalChannel}`
                  : cam.persisted && cam.hasUrl
                    ? '•••••••• (unchanged)'
                    : 'rtsp://user:password@ip:554/Streaming/Channels/id'
              "
              :disabled="disabled"
              class="w-full font-mono"
              @update:model-value="cam.useGlobalChannel = undefined"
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
        </div>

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
              <p class="font-medium text-highlighted">Entrance counting</p>
              <p class="text-muted">
                {{
                  cam.doorGeometry
                    ? doorwaySummary(cam.doorGeometry)
                    : "Mark the doorway and IN direction to count people entering and leaving."
                }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-crosshair"
              :label="cam.doorGeometry ? 'Recalibrate' : 'Calibrate Doorway'"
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

        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-default bg-muted/20 p-3"
        >
          <div class="flex items-center gap-3">
            <img
              v-if="cam.tableReferenceImage"
              :src="cam.tableReferenceImage"
              :alt="`Table zones for ${cam.label || 'camera'}`"
              class="h-14 w-24 shrink-0 rounded border border-default object-cover"
            />
            <div
              v-else
              class="flex h-14 w-24 shrink-0 items-center justify-center rounded border border-dashed border-default bg-default text-muted"
            >
              <UIcon name="i-lucide-utensils" class="size-5" />
            </div>

            <div class="min-w-0 text-xs">
              <p class="font-medium text-highlighted">Table Diary</p>
              <p class="text-muted">
                {{
                  cam.tableZones.length
                    ? cam.tableZones.map((zone) => zone.name).join(", ")
                    : "Mark tables and the queue to track cleaning and waiting."
                }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-utensils"
              :label="cam.tableZones.length ? 'Edit Tables' : 'Set Up Tables'"
              color="primary"
              variant="outline"
              size="xs"
              :disabled="disabled"
              @click="emit('setUpTables', index)"
            />
            <UButton
              v-if="cam.tableZones.length"
              icon="i-lucide-x"
              label="Clear"
              color="neutral"
              variant="ghost"
              size="xs"
              :disabled="disabled"
              @click="clearTables(cam)"
            />
          </div>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-default bg-muted/20 p-3"
        >
          <div class="flex items-center gap-3">
            <img
              v-if="cam.counterReferenceImage"
              :src="cam.counterReferenceImage"
              :alt="`Counter area for ${cam.label || 'camera'}`"
              class="h-14 w-24 shrink-0 rounded border border-default object-cover"
            />
            <div
              v-else
              class="flex h-14 w-24 shrink-0 items-center justify-center rounded border border-dashed border-default bg-default text-muted"
            >
              <UIcon name="i-lucide-shopping-bag" class="size-5" />
            </div>

            <div class="min-w-0 text-xs">
              <p class="font-medium text-highlighted">Order counting</p>
              <p class="text-muted">
                {{
                  cam.counterArea
                    ? "Orders here are compared with walk-ins."
                    : "Mark where customers order to check the entrance count."
                }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-shopping-bag"
              :label="cam.counterArea ? 'Edit Counter' : 'Set Up Counter'"
              color="primary"
              variant="outline"
              size="xs"
              :disabled="disabled"
              @click="emit('setUpCounter', index)"
            />
            <UButton
              v-if="cam.counterArea"
              icon="i-lucide-x"
              label="Clear"
              color="neutral"
              variant="ghost"
              size="xs"
              :disabled="disabled"
              @click="clearCounter(cam)"
            />
          </div>
        </div>
      </div>
    </div>

    <UModal
      v-model:open="resetOpen"
      title="Reset to Global RTSP"
      :description="`Use the shared connection for ${resetCamera?.label || 'this camera'}.`"
      :ui="{ footer: 'justify-end' }"
    >
      <template #body>
        <UForm
          :id="resetFormId"
          :schema="resetSchema"
          :state="resetState"
          :disabled="disabled"
          novalidate
          @submit="resetToGlobal"
        >
          <UFormField name="channel" label="Channel number" required>
            <UInput v-model="resetState.channel" type="number" min="1" class="w-full" />
          </UFormField>
        </UForm>
      </template>
      <template #footer="{ close }">
        <UButton type="button" label="Cancel" color="neutral" variant="ghost" @click="close" />
        <UButton type="submit" :form="resetFormId" label="Use Global RTSP" :disabled="disabled" />
      </template>
    </UModal>

    <template #footer>
      <UButton
        type="button"
        icon="i-lucide-plus"
        label="Add Camera"
        color="primary"
        size="sm"
        :disabled="disabled || !availableSlots"
        @click="addCamera"
      />
    </template>
  </UCard>
</template>
