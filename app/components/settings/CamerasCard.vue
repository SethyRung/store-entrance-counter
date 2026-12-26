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
const selectedKey = defineModel<string>("selectedKey", { required: true });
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
  { label: "Outside, facing the entrance", value: "outside" },
  { label: "Inside, facing the entrance", value: "inside" },
  { label: "Overhead, looking down", value: "overhead" },
];

// Small screens show the list until a camera is chosen; wider ones always show a camera.
const shownIndex = computed(() =>
  Math.max(
    0,
    cameras.value.findIndex((cam) => cam.key === selectedKey.value),
  ),
);
const shown = computed(() => cameras.value[shownIndex.value]);

const features = computed(() => {
  const cam = shown.value;
  if (!cam) return [];
  return [
    {
      title: "Entrance counting",
      icon: "i-lucide-door-open",
      active: Boolean(cam.doorGeometry),
      clearable: Boolean(cam.doorGeometry || cam.referenceImage || cam.hasReferenceImage),
      image: cam.referenceImage,
      summary: cam.doorGeometry
        ? "Counts people entering and leaving."
        : "Mark the doorway to count people entering and leaving.",
      action: cam.doorGeometry ? "Edit Doorway" : "Set Up Doorway",
      edit: () => emit("calibrate", shownIndex.value),
      clear: () => clearCalibration(cam),
    },
    {
      title: "Table Diary",
      icon: "i-lucide-utensils",
      active: cam.tableZones.length > 0,
      clearable: cam.tableZones.length > 0,
      image: cam.tableReferenceImage,
      summary: cam.tableZones.length
        ? cam.tableZones.map((zone) => zone.name).join(", ")
        : "Mark tables and the queue to track cleaning and waiting.",
      action: cam.tableZones.length ? "Edit Tables" : "Set Up Tables",
      edit: () => emit("setUpTables", shownIndex.value),
      clear: () => clearTables(cam),
    },
    {
      title: "Order counting",
      icon: "i-lucide-shopping-bag",
      active: Boolean(cam.counterArea),
      clearable: Boolean(cam.counterArea),
      image: cam.counterReferenceImage,
      summary: cam.counterArea
        ? "Compares orders here with walk-ins."
        : "Mark where customers order to check the entrance count.",
      action: cam.counterArea ? "Edit Counter" : "Set Up Counter",
      edit: () => emit("setUpCounter", shownIndex.value),
      clear: () => clearCounter(cam),
    },
  ];
});

function cameraImage(cam: CameraFormRow) {
  return cam.referenceImage ?? cam.tableReferenceImage ?? cam.counterReferenceImage;
}

function cameraRoles(cam: CameraFormRow) {
  const roles = [
    cam.doorGeometry && "Entrance",
    cam.tableZones.length && "Tables",
    cam.counterArea && "Orders",
  ].filter(Boolean);
  return roles.join(" · ") || "Preview only";
}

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
  if (availableSlots.value <= 0) return;
  const cam = newCamera();
  cameras.value.push(cam);
  selectedKey.value = cam.key;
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
    selectedKey.value = "";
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
  <UCard :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Cameras</h2>
          <p class="text-sm text-muted">Choose a camera to change what it watches.</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <SettingsGlobalRtspSetup
            v-model:open="globalSetupOpen"
            :available-slots="availableSlots"
            :has-saved="hasGlobalRtsp"
            :staged-connection="globalRtsp"
            :disabled="disabled"
            @configure="configureGlobalRtsp"
          />
          <UButton
            type="button"
            icon="i-lucide-plus"
            label="Add Camera"
            size="sm"
            :disabled="disabled || !availableSlots"
            @click="addCamera"
          />
        </div>
      </div>
    </template>

    <UEmpty
      v-if="!shown"
      icon="i-lucide-camera-off"
      variant="naked"
      title="No cameras yet"
      description="Use Recorder Setup to add every camera on one recorder, or add a single camera."
    />

    <div v-else class="lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <ul
        aria-label="Cameras"
        class="space-y-1 p-2 lg:block lg:border-e lg:border-default"
        :class="{ hidden: selectedKey }"
      >
        <li
          v-for="(cam, index) in cameras"
          :key="cam.key"
          :draggable="canSort"
          class="flex items-center rounded-lg ring-inset transition-colors"
          :class="[
            cam === shown ? 'lg:bg-elevated' : 'hover:bg-elevated/50',
            dragIndex !== null && dropIndex === index && dragIndex !== index
              ? 'ring-1 ring-primary'
              : '',
            dragIndex === index ? 'opacity-60' : '',
          ]"
          @dragstart="onDragStart(index, $event)"
          @dragover="onDragOver(index, $event)"
          @drop="onDrop(index, $event)"
          @dragend="onDragEnd"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
            :aria-current="cam === shown ? 'true' : undefined"
            @click="selectedKey = cam.key"
          >
            <img
              v-if="cameraImage(cam)"
              :src="cameraImage(cam)!"
              alt=""
              draggable="false"
              class="h-10 w-16 shrink-0 rounded-md object-cover"
            />
            <span
              v-else
              class="flex h-10 w-16 shrink-0 items-center justify-center rounded-md bg-accented/50 text-muted"
            >
              <UIcon name="i-lucide-cctv" class="size-4" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-highlighted">
                {{ cam.label || "Unnamed camera" }}
              </span>
              <span class="block truncate text-xs text-muted">{{ cameraRoles(cam) }}</span>
            </span>
            <UBadge v-if="!cam.persisted" color="warning" variant="subtle" size="sm" label="New" />
          </button>
          <UIcon
            v-if="canSort"
            name="i-lucide-grip-vertical"
            class="mx-1 size-4 shrink-0 cursor-grab text-dimmed max-lg:hidden"
          />
        </li>
      </ul>

      <section
        :key="shown.key"
        :aria-label="shown.label || 'Unnamed camera'"
        class="min-w-0 lg:block"
        :class="{ hidden: !selectedKey }"
      >
        <div class="flex items-center gap-1 border-b border-default px-4 py-3 sm:px-6">
          <UButton
            type="button"
            icon="i-lucide-arrow-left"
            aria-label="Back to cameras"
            color="neutral"
            variant="ghost"
            class="-ms-2 lg:hidden"
            @click="selectedKey = ''"
          />
          <h3 class="min-w-0 flex-1 truncate font-semibold text-highlighted">
            {{ shown.label || "Unnamed camera" }}
          </h3>
          <template v-if="cameras.length > 1">
            <UButton
              type="button"
              icon="i-lucide-arrow-up"
              aria-label="Move camera up"
              color="neutral"
              variant="ghost"
              :disabled="disabled || shownIndex === 0"
              @click="moveCamera(shownIndex, shownIndex - 1)"
            />
            <UButton
              type="button"
              icon="i-lucide-arrow-down"
              aria-label="Move camera down"
              color="neutral"
              variant="ghost"
              :disabled="disabled || shownIndex === cameras.length - 1"
              @click="moveCamera(shownIndex, shownIndex + 1)"
            />
          </template>
          <UButton
            type="button"
            icon="i-lucide-trash-2"
            aria-label="Remove camera"
            color="error"
            variant="ghost"
            :disabled="disabled"
            @click="removeCamera(shownIndex)"
          />
        </div>

        <div class="space-y-6 p-4 sm:p-6">
          <div class="space-y-4">
            <UFormField :name="`cameras.${shownIndex}.label`" label="Name" required>
              <UInput
                :id="`settings-camera-${shown.key}-label`"
                v-model="shown.label"
                placeholder="Front door"
                :disabled="disabled"
                class="w-full"
              />
            </UFormField>

            <UFormField
              :name="`cameras.${shownIndex}.rtspUrl`"
              label="Stream URL"
              :required="!shown.persisted && shown.useGlobalChannel === undefined"
              :help="
                shown.useGlobalChannel !== undefined
                  ? `Uses channel ${shown.useGlobalChannel} on the recorder once you save.`
                  : shown.persisted && shown.hasUrl
                    ? 'Stored encrypted. Leave blank to keep it.'
                    : 'The full rtsp:// or rtsps:// address, including the username and password.'
              "
            >
              <template #hint>
                <UButton
                  type="button"
                  label="Use Recorder"
                  variant="link"
                  size="xs"
                  class="p-0"
                  :disabled="disabled"
                  @click="openReset(shown)"
                />
              </template>
              <UInput
                :id="`settings-camera-${shown.key}-url`"
                v-model="shown.rtspUrl"
                :type="revealedKeys[shown.key] ? 'text' : 'password'"
                autocomplete="new-password"
                :placeholder="
                  shown.useGlobalChannel !== undefined
                    ? `Recorder · Channel ${shown.useGlobalChannel}`
                    : shown.persisted && shown.hasUrl
                      ? '•••••••• (unchanged)'
                      : 'rtsp://user:password@ip:554/Streaming/Channels/101'
                "
                :disabled="disabled"
                class="w-full font-mono"
                @update:model-value="shown.useGlobalChannel = undefined"
              >
                <template #trailing>
                  <button
                    type="button"
                    class="text-muted hover:text-default"
                    :aria-label="revealedKeys[shown.key] ? 'Hide stream URL' : 'Show stream URL'"
                    @click="revealedKeys[shown.key] = !revealedKeys[shown.key]"
                  >
                    <UIcon
                      :name="revealedKeys[shown.key] ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                      class="size-4"
                    />
                  </button>
                </template>
              </UInput>
            </UFormField>
          </div>

          <div>
            <h4 class="text-sm font-medium text-highlighted">What this camera watches</h4>
            <ul class="mt-2 divide-y divide-default rounded-lg border border-default">
              <li
                v-for="feature in features"
                :key="feature.title"
                class="flex flex-wrap items-center gap-3 p-3"
              >
                <img
                  v-if="feature.image"
                  :src="feature.image"
                  :alt="`${feature.title} area on ${shown.label || 'this camera'}`"
                  class="h-14 w-24 shrink-0 rounded-md object-cover"
                />
                <span
                  v-else
                  class="flex h-14 w-24 shrink-0 items-center justify-center rounded-md"
                  :class="feature.active ? 'bg-primary/10 text-primary' : 'bg-elevated text-muted'"
                >
                  <UIcon :name="feature.icon" class="size-5" />
                </span>
                <div class="min-w-40 flex-1">
                  <p class="flex items-center gap-2 text-sm font-medium text-highlighted">
                    {{ feature.title }}
                    <UBadge
                      v-if="feature.active"
                      color="success"
                      variant="subtle"
                      size="sm"
                      label="On"
                    />
                  </p>
                  <p class="text-sm text-muted">{{ feature.summary }}</p>
                </div>
                <div class="flex items-center gap-1">
                  <UButton
                    v-if="feature.clearable"
                    type="button"
                    label="Clear"
                    :aria-label="`Clear ${feature.title}`"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    :disabled="disabled"
                    @click="feature.clear"
                  />
                  <UButton
                    type="button"
                    :label="feature.action"
                    color="neutral"
                    variant="outline"
                    size="sm"
                    :disabled="disabled"
                    @click="feature.edit"
                  />
                </div>
              </li>
            </ul>
          </div>

          <div v-if="shown.doorGeometry" class="space-y-4">
            <h4 class="text-sm font-medium text-highlighted">Help Gemini read the doorway</h4>
            <UFormField :name="`cameras.${shownIndex}.viewSide`" label="Camera position">
              <USelect
                v-model="shown.viewSide"
                :items="viewSideItems"
                :disabled="disabled"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :name="`cameras.${shownIndex}.doorNotes`"
              label="Doorway description"
              help="Say where the door is and which way people move when they enter."
            >
              <UTextarea
                v-model="shown.doorNotes"
                :rows="3"
                :maxlength="300"
                placeholder="Glass door on the right. People enter by walking toward the counter."
                :disabled="disabled"
                class="w-full"
              />
            </UFormField>
          </div>
        </div>
      </section>
    </div>

    <UModal
      v-model:open="resetOpen"
      title="Use Recorder"
      :description="`Use the shared recorder connection for ${resetCamera?.label || 'this camera'}.`"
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
        <UButton type="submit" :form="resetFormId" label="Use Recorder" :disabled="disabled" />
      </template>
    </UModal>
  </UCard>
</template>
