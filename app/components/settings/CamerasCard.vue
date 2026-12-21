<script setup lang="ts">
import { MAX_CAMERAS } from "#shared/utils/settings";

export interface CameraFormRow {
  key: string;
  id: string;
  label: string;
  rtspUrl: string;
  persisted: boolean;
  hasUrl: boolean;
}

const props = defineProps<{
  disabled?: boolean;
}>();

const cameras = defineModel<CameraFormRow[]>({ required: true });
const revealedKeys = reactive<Record<string, boolean>>({});
const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);

const canSort = computed(() => !props.disabled && cameras.value.length > 1);

function addCamera() {
  if (cameras.value.length >= MAX_CAMERAS) return;
  cameras.value.push({
    key: crypto.randomUUID(),
    id: "",
    label: "",
    rtspUrl: "",
    persisted: false,
    hasUrl: false,
  });
}

function removeCamera(index: number) {
  const removed = cameras.value.splice(index, 1)[0];
  if (removed) {
    delete revealedKeys[removed.key];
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
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">RTSP Cameras</h2>
          <p class="text-xs text-muted">
            Stream credentials are encrypted with AES-256-GCM before storage in
            <code class="font-mono">app_settings</code>.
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
      description="Add an entrance camera ID and RTSP stream URL to enable live preview and background counting."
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
          <div class="flex items-center gap-2">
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
            help="Display name shown on Live Monitor. You can rename this anytime."
          >
            <UInput
              :id="`settings-camera-${cam.key}-label`"
              v-model="cam.label"
              placeholder="Main Entrance"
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
      </div>
    </div>
  </UCard>
</template>
