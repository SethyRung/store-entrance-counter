<script setup lang="ts">
import type { CrossingEvent } from "~~/shared/types/counter";

const props = defineProps<{
  event: CrossingEvent | null;
  description?: string;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  save: [id: string, entries: number, exits: number];
}>();

const editEntries = ref(0);
const editExits = ref(0);

watch(
  () => [open.value, props.event] as const,
  ([isOpen, evt]) => {
    if (isOpen && evt) {
      editEntries.value = evt.entries;
      editExits.value = evt.exits;
    }
  },
  { immediate: true },
);

const onSave = () => {
  if (!props.event) return;
  emit("save", props.event.id, editEntries.value, editExits.value);
  open.value = false;
};
</script>

<template>
  <UModal
    v-model:open="open"
    title="Adjust Crossing Counts"
    :description="
      props.description ??
      'Override entry/exit counts for this window; store occupancy recalculates automatically.'
    "
    :ui="{ footer: 'justify-end' }"
  >
    <template #body>
      <div class="grid grid-cols-2 gap-4">
        <UFormField label="Entries">
          <UInput v-model.number="editEntries" type="number" min="0" />
        </UFormField>
        <UFormField label="Exits">
          <UInput v-model.number="editExits" type="number" min="0" />
        </UFormField>
      </div>
    </template>

    <template #footer="{ close }">
      <UButton label="Cancel" color="neutral" variant="outline" @click="close" />
      <UButton label="Save Counts" color="primary" @click="onSave" />
    </template>
  </UModal>
</template>
