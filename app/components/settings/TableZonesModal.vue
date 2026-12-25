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

function deleteZone(id: string) {
  drafts.value = drafts.value.filter((draft) => draft.id !== id);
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
    layers-label="Tables & queue"
    :apply-blocker="hasUnnamed ? 'Every table needs a name.' : undefined"
    @apply="onApply"
  >
    <template #layer-name="{ layer }">
      <UInput
        v-for="draft in drafts.filter(({ id }) => id === layer.id)"
        :key="draft.id"
        v-model="draft.name"
        aria-label="Name"
        :color="draft.name.trim() ? 'neutral' : 'error'"
        :highlight="!draft.name.trim()"
        maxlength="40"
        size="sm"
        class="w-full"
      />
    </template>

    <template #layer-action="{ layer }">
      <UButton
        icon="i-lucide-trash-2"
        :aria-label="`Delete ${layer.label}`"
        color="neutral"
        variant="ghost"
        size="xs"
        square
        :disabled="drafts.length === 1"
        @click="deleteZone(layer.id)"
      />
    </template>

    <template #layers-footer>
      <div class="grid grid-cols-2 gap-2">
        <UButton
          icon="i-lucide-plus"
          label="Table"
          aria-label="Add Table"
          color="neutral"
          variant="outline"
          size="sm"
          block
          :disabled="isFull"
          @click="addZone('table')"
        />
        <UButton
          icon="i-lucide-plus"
          label="Queue"
          aria-label="Add Queue"
          color="neutral"
          variant="outline"
          size="sm"
          block
          :disabled="isFull || queueExists"
          @click="addZone('queue')"
        />
      </div>
    </template>
  </FrameCameraShapeModal>
</template>
