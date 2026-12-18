<script setup lang="ts">
import type { CrossingEvent } from "~~/shared/types/counter";
import { formatTimestamp } from "~~/shared/utils/export";

const props = defineProps<{
  events: CrossingEvent[];
}>();

const emit = defineEmits<{
  approve: [id: string];
  adjust: [id: string, entries: number, exits: number];
}>();

const editingEvent = ref<CrossingEvent | null>(null);
const isEditOpen = ref(false);

const openEdit = (evt: CrossingEvent) => {
  editingEvent.value = evt;
  isEditOpen.value = true;
};

const saveEdit = (id: string, entries: number, exits: number) => {
  emit("adjust", id, entries, exits);
};
</script>

<template>
  <div class="space-y-2.5">
    <div
      v-if="props.events.length === 0"
      class="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-default p-4 text-center"
    >
      <UIcon name="i-lucide-activity" class="mb-2 size-6 text-muted" />
      <p class="text-sm font-medium text-default">No analyzed windows yet</p>
      <p class="text-xs text-muted">Start video playback to stream real-time crossing events.</p>
    </div>

    <div v-else class="max-h-[420px] space-y-2 overflow-y-auto pr-1">
      <div
        v-for="evt in props.events.slice(0, 30)"
        :key="evt.id"
        class="flex items-start gap-3 rounded-lg border border-default bg-elevated/60 p-2.5"
      >
        <img
          v-if="evt.thumbnailDataUrl"
          :src="evt.thumbnailDataUrl"
          alt="Captured CCTV window"
          class="h-12 w-20 shrink-0 rounded border border-default object-cover"
        />
        <div
          v-else
          class="flex h-12 w-20 shrink-0 items-center justify-center rounded border border-default bg-muted text-muted"
        >
          <UIcon name="i-lucide-film" class="size-4" />
        </div>

        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <span class="font-mono text-xs font-medium text-highlighted">
              {{ formatTimestamp(evt.windowStartSec) }}–{{ formatTimestamp(evt.windowEndSec) }}
            </span>

            <div class="flex items-center gap-1">
              <UBadge
                v-if="evt.entries > 0"
                color="success"
                variant="subtle"
                size="xs"
                :label="`+${evt.entries} In`"
              />
              <UBadge
                v-if="evt.exits > 0"
                color="warning"
                variant="subtle"
                size="xs"
                :label="`-${evt.exits} Out`"
              />
              <UBadge
                v-if="evt.entries === 0 && evt.exits === 0"
                color="neutral"
                variant="subtle"
                size="xs"
                label="No crossing"
              />
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
            <span>Occ: <strong class="text-default">{{ evt.occupancyAfter }}</strong></span>
            <span
              >Conf: {{ Math.round(((evt.entryConfidence + evt.exitConfidence) / 2) * 100) }}%</span
            >
            <span>{{ evt.latencyMs }}ms</span>
          </div>

          <div
            v-if="evt.needsReview"
            class="flex flex-wrap items-center justify-between gap-2 pt-1"
          >
            <UBadge
              :color="evt.reviewStatus === 'pending' ? 'warning' : 'success'"
              variant="soft"
              size="xs"
              :label="evt.reviewStatus === 'pending' ? 'Needs Review' : evt.reviewStatus"
            />

            <div v-if="evt.reviewStatus === 'pending'" class="flex items-center gap-1">
              <UButton
                size="xs"
                color="primary"
                variant="ghost"
                label="Approve"
                @click="emit('approve', evt.id)"
              />
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                label="Edit"
                @click="openEdit(evt)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <AdjustEventModal v-model:open="isEditOpen" :event="editingEvent" @save="saveEdit" />
  </div>
</template>
