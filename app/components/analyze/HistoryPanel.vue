<script setup lang="ts">
import type { ImageAnalysisEntry } from "#shared/types/counter";

defineProps<{
  active: ImageAnalysisEntry | null;
  history: ImageAnalysisEntry[];
}>();

const emit = defineEmits<{
  select: [entry: ImageAnalysisEntry];
}>();
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Session History</h2>
          <p class="text-xs text-muted">Up to 10 snapshots tested in this browser session</p>
        </div>
        <UBadge
          v-if="history.length > 0"
          color="neutral"
          variant="subtle"
          :label="`${history.length} / 10`"
        />
      </div>
    </template>

    <UEmpty
      v-if="history.length === 0"
      icon="i-lucide-history"
      variant="naked"
      title="No tested images"
      description="Analyzed images appear here for quick comparison."
    />

    <div v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <button
        v-for="item in history"
        :key="item.id"
        type="button"
        class="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors"
        :class="
          active?.id === item.id
            ? 'border-primary bg-primary/5'
            : 'border-default hover:border-primary/60 hover:bg-muted/40'
        "
        @click="emit('select', item)"
      >
        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-highlighted">{{ item.fileName }}</p>
          <p class="text-xs text-muted">
            {{ item.mimeType }} · {{ formatRelativeTime(item.analyzedAt) }}
          </p>
        </div>
        <UBadge
          v-if="item.result"
          :color="item.result.overLimit ? 'warning' : 'success'"
          variant="subtle"
          size="sm"
          :label="item.result.overLimit ? '>100' : String(item.result.count ?? 0)"
        />
        <UBadge
          v-else
          :color="item.safetyDetails ? 'warning' : 'error'"
          variant="subtle"
          size="sm"
          :label="item.safetyDetails ? 'blocked' : 'error'"
        />
      </button>
    </div>
  </UCard>
</template>
