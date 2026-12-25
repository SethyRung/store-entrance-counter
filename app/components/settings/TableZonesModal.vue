<script setup lang="ts">
import type { TableZone, TableZoneKind } from "#shared/types/tables";

const props = defineProps<{
  cameraId: string;
  cameraLabel: string;
  persisted: boolean;
  initialZones: readonly TableZone[];
  initialReferenceImage: string | null;
  /** Zones on the store's other cameras. */
  otherZones: readonly TableZone[];
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  apply: [payload: { tableZones: TableZone[]; tableReferenceImage: string }];
}>();

const drafts = ref<TableZoneDraft[]>([createTableZoneDraft("table", [])]);
const initialDrawing = computed<FrameDrawing>(() =>
  Object.fromEntries(props.initialZones.map((zone) => [zone.id, zone.area])),
);
const layers = computed(
  () => drafts.value.map(tableZoneLayer) as [FrameShapeLayer, ...FrameShapeLayer[]],
);
const isFull = computed(() => drafts.value.length >= MAX_TABLE_ZONES_PER_CAMERA);
const queueExists = computed(() =>
  [...props.otherZones, ...drafts.value].some((zone) => zone.kind === "queue"),
);
const hasUnnamed = computed(() => drafts.value.some((draft) => !draft.name.trim()));

function newDraft(kind: TableZoneKind) {
  return createTableZoneDraft(
    kind,
    [...props.otherZones, ...drafts.value].map((zone) => zone.name),
  );
}

function addZone(kind: TableZoneKind) {
  drafts.value.push(newDraft(kind));
}

function onApply({ drawing, image }: { drawing: FrameDrawing; image: string }) {
  emit("apply", {
    tableZones: applyTableZoneDrawing(drafts.value, drawing),
    tableReferenceImage: image,
  });
}

watch(open, (isOpen) => {
  if (!isOpen) return;
  drafts.value = props.initialZones.map(({ id, name, kind }) => ({ id, name, kind }));
  if (!drafts.value.length) addZone("table");
});
</script>

<template>
  <FrameCameraShapeModal
    v-model:open="open"
    :title="`Set Up Tables — ${cameraLabel || 'Camera'}`"
    apply-label="Apply Zones"
    :camera-id="cameraId"
    :persisted="persisted"
    :layers="layers"
    :initial-drawing="initialDrawing"
    :fallback-image="initialReferenceImage"
    :apply-disabled="hasUnnamed"
    @apply="onApply"
  >
    <template #before>
      <div class="mb-4 space-y-3">
        <p class="text-xs text-muted">
          Outline each table together with its seats. Mark the queue where customers wait to be
          served. The store can have one queue.
        </p>
        <ul class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <li v-for="(draft, index) in drafts" :key="draft.id" class="flex items-center gap-1">
            <UInput
              v-model="draft.name"
              :icon="draft.kind === 'queue' ? 'i-lucide-users' : 'i-lucide-utensils'"
              :aria-label="draft.kind === 'queue' ? 'Queue name' : 'Table name'"
              :color="draft.name.trim() ? 'neutral' : 'error'"
              :highlight="!draft.name.trim()"
              maxlength="40"
              size="sm"
              class="min-w-0 flex-1"
            />
            <UButton
              icon="i-lucide-trash-2"
              :aria-label="`Delete ${draft.name || 'zone'}`"
              color="neutral"
              variant="ghost"
              size="sm"
              square
              :disabled="drafts.length === 1"
              @click="drafts.splice(index, 1)"
            />
          </li>
        </ul>
        <div class="flex flex-wrap gap-2">
          <UButton
            icon="i-lucide-plus"
            label="Add Table"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="isFull"
            @click="addZone('table')"
          />
          <UButton
            icon="i-lucide-plus"
            label="Add Queue"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="isFull || queueExists"
            @click="addZone('queue')"
          />
        </div>
      </div>
    </template>
  </FrameCameraShapeModal>
</template>
