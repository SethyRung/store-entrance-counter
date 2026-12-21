<script setup lang="ts">
import type { CountingWindowRecord, CountingWindowStatus } from "#shared/types/counter";
import { MAX_ENTRANCE_WINDOW_COUNT } from "#shared/utils/settings";
import type { TableColumn } from "@nuxt/ui";

const props = defineProps<{
  windows: CountingWindowRecord[];
  totalWindows: number;
  hasMore: boolean;
  cameraLabels: Map<string, string>;
  loading?: boolean;
  loadingMore?: boolean;
}>();

const emit = defineEmits<{
  loadMore: [];
}>();

const statusFilter = ref<string>("all");

const statusItems = [
  { label: "All statuses", value: "all" },
  { label: "Scored", value: "scored" },
  { label: "Scoring", value: "scoring" },
  { label: "Skipped", value: "skipped" },
  { label: "Dropped", value: "dropped" },
  { label: "Error", value: "error" },
];

const filteredWindows = computed(() => {
  if (statusFilter.value === "all") return props.windows;
  return props.windows.filter((win) => win.status === statusFilter.value);
});

const columns: TableColumn<CountingWindowRecord>[] = [
  { accessorKey: "windowStart", header: "Window" },
  { accessorKey: "cameraIds", header: "Angles" },
  { accessorKey: "status", header: "Status" },
  {
    accessorKey: "entryCount",
    header: "Walk-Ins",
    meta: { class: { th: "text-right", td: "text-right" } },
  },
  { accessorKey: "probabilities", header: "Confidence & Distribution" },
];

function rowId(row: { id?: string }) {
  return row.id ?? "";
}

function statusColor(status: CountingWindowStatus) {
  if (status === "scored") return "success" as const;
  if (status === "scoring") return "primary" as const;
  if (status === "dropped") return "warning" as const;
  if (status === "error") return "error" as const;
  return "neutral" as const;
}

function topProbabilities(probs: Record<string, number> | null) {
  if (!probs) return [];
  return Object.entries(probs)
    .filter(([, value]) => value > 0.005)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Scored Clip Windows</h2>
          <p class="text-xs text-muted">
            {{
              totalWindows === 0
                ? "Automated 5–60s entrance window metadata (video clips are discarded after scoring)."
                : `Showing ${windows.length} of ${totalWindows} window${totalWindows === 1 ? "" : "s"} in date range (clips discarded after scoring)`
            }}
          </p>
        </div>

        <USelect v-model="statusFilter" :items="statusItems" size="sm" class="w-40" />
      </div>
    </template>

    <UTable
      :data="filteredWindows"
      :columns="columns"
      :loading="loading"
      :get-row-id="rowId"
      empty="No automated clip windows recorded for this date range."
      class="w-full"
    >
      <template #windowStart-cell="{ row }">
        <div>
          <p class="font-medium tabular-nums text-highlighted">
            {{ formatClockTime(row.original.windowStart) }} –
            {{ formatClockTime(row.original.windowEnd) }}
          </p>
          <p class="text-xs text-muted">
            {{ row.original.storeDate }} · {{ row.original.overlapSec }}s ctx
          </p>
        </div>
      </template>

      <template #cameraIds-cell="{ row }">
        <div class="flex flex-wrap gap-1">
          <UBadge
            v-for="camId in row.original.cameraIds"
            :key="camId"
            color="neutral"
            variant="subtle"
            size="xs"
            :label="cameraLabels.get(camId) ?? camId"
          />
          <span v-if="row.original.cameraIds.length === 0" class="text-xs text-muted">None</span>
        </div>
      </template>

      <template #status-cell="{ row }">
        <div class="flex items-center gap-2">
          <UBadge
            :color="statusColor(row.original.status)"
            variant="subtle"
            size="sm"
            :label="row.original.status"
          />
          <UTooltip v-if="row.original.errorMessage" :text="row.original.errorMessage">
            <UIcon name="i-lucide-info" class="size-3.5 text-muted" />
          </UTooltip>
        </div>
      </template>

      <template #entryCount-cell="{ row }">
        <div class="flex items-center justify-end gap-1.5">
          <UTooltip
            v-if="row.original.status === 'scored' && row.original.overLimit"
            :text="`Over ${MAX_ENTRANCE_WINDOW_COUNT} walk-ins — not auto-added; review daily total manually.`"
          >
            <UBadge
              color="warning"
              variant="subtle"
              size="sm"
              :label="`>${MAX_ENTRANCE_WINDOW_COUNT}`"
            />
          </UTooltip>
          <span v-else class="font-semibold tabular-nums text-highlighted">
            {{ row.original.status === "scored" ? `+${row.original.entryCount ?? 0}` : "—" }}
          </span>
        </div>
      </template>

      <template #probabilities-cell="{ row }">
        <div v-if="row.original.status === 'scored'" class="space-y-1">
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span v-if="row.original.hasEntryConfidence !== null">
              Entry flag: {{ formatPercent(row.original.hasEntryConfidence) }}
            </span>
            <span v-if="row.original.entryCountConfidence !== null">
              Count: {{ formatPercent(row.original.entryCountConfidence) }}
            </span>
          </div>
          <div class="flex flex-wrap gap-1">
            <UBadge
              v-for="[level, prob] in topProbabilities(row.original.probabilities)"
              :key="level"
              color="neutral"
              variant="outline"
              size="xs"
              class="tabular-nums"
              :label="`${level}: ${formatPercent(prob)}`"
            />
          </div>
        </div>
        <span v-else class="text-xs text-muted">{{ row.original.errorMessage || "—" }}</span>
      </template>
    </UTable>

    <div v-if="hasMore" class="mt-4 flex justify-center border-t border-default pt-4">
      <UButton
        icon="i-lucide-chevron-down"
        label="Load more windows"
        color="neutral"
        variant="outline"
        size="sm"
        :loading="loadingMore"
        @click="emit('loadMore')"
      />
    </div>
  </UCard>
</template>
