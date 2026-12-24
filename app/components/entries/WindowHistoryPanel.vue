<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";

const props = defineProps<{
  windows: CountingWindowRecord[];
  page: number;
  pageSize: number;
  totalWindows: number;
  cameraLabels: Map<string, string>;
  loading?: boolean;
  error?: string | null;
}>();

const emit = defineEmits<{
  "update:page": [page: number];
  corrected: [];
}>();

const filter = defineModel<CountingWindowFilter | "all">("filter", { required: true });
const correctingWindow = ref<CountingWindowRecord | null>(null);
const visibleRange = computed(() => {
  const offset = (props.page - 1) * props.pageSize;
  const first = formatNumber(offset + 1);
  return props.windows.length > 1
    ? `${first}–${formatNumber(offset + props.windows.length)}`
    : first;
});

const statusItems: { label: string; value: CountingWindowFilter | "all" }[] = [
  { label: "All statuses", value: "all" },
  { label: "Review queue", value: "needs-review" },
  { label: "Scored", value: "scored" },
  { label: "Scoring", value: "scoring" },
  { label: "Skipped", value: "skipped" },
  { label: "Dropped", value: "dropped" },
  { label: "Error", value: "error" },
];

const columns: TableColumn<CountingWindowRecord>[] = [
  { accessorKey: "windowStart", header: "Window" },
  { accessorKey: "cameraIds", header: "Angles" },
  { accessorKey: "status", header: "Status" },
  {
    accessorKey: "entryCount",
    header: "Walk-Ins",
    meta: { class: { th: "text-right", td: "text-right" } },
  },
  {
    accessorKey: "exitCount",
    header: "Walk-Outs",
    meta: { class: { th: "text-right", td: "text-right" } },
  },
  { accessorKey: "probabilities", header: "Confidence & Distribution" },
];

function onCorrected() {
  correctingWindow.value = null;
  emit("corrected");
}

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

function formatWalkOuts(window: CountingWindowRecord) {
  const count = window.exitCount ?? window.correction?.exits;
  return count == null ? "—" : formatNumber(count);
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Counting Windows</h2>
          <p class="text-xs text-muted" role="status">
            <template v-if="loading">Loading windows…</template>
            <template v-else-if="windows.length">
              Showing {{ visibleRange }} of {{ formatNumber(totalWindows) }} matching windows
            </template>
            <template v-else>0 matching windows</template>
          </p>
        </div>

        <USelect
          v-model="filter"
          :items="statusItems"
          aria-label="Filter counting windows"
          size="sm"
          class="w-40"
        />
      </div>
    </template>

    <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mb-4" />
    <UTable
      :data="windows"
      :columns="columns"
      :loading="loading"
      :get-row-id="rowId"
      :empty="filter === 'needs-review' ? 'No windows awaiting review.' : 'No matching windows.'"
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
          <UBadge
            v-if="row.original.correction"
            color="neutral"
            variant="outline"
            size="sm"
            label="Reviewed"
          />
          <UButton
            v-else-if="isCountingWindowReviewable(row.original)"
            label="Review"
            variant="soft"
            size="xs"
            @click="correctingWindow = row.original"
          />
        </div>
      </template>

      <template #entryCount-cell="{ row }">
        <div class="flex items-center justify-end gap-1.5">
          <span
            v-if="row.original.correction && row.original.entryCount === null"
            class="font-semibold tabular-nums text-highlighted"
          >
            {{ formatNumber(row.original.correction.entries) }}
          </span>
          <UTooltip
            v-else-if="row.original.status === 'scored' && row.original.overLimit"
            text="Review this window to confirm the count."
          >
            <UBadge
              color="warning"
              variant="subtle"
              size="sm"
              :label="`>${MAX_ENTRANCE_WINDOW_COUNT}`"
            />
          </UTooltip>
          <span v-else class="font-semibold tabular-nums text-highlighted">
            {{
              row.original.entryCount === null ? "—" : `+${formatNumber(row.original.entryCount)}`
            }}
          </span>
        </div>
      </template>

      <template #exitCount-cell="{ row }">
        <UBadge
          v-if="row.original.exitOverLimit && row.original.correction?.exits === undefined"
          color="warning"
          variant="subtle"
          size="sm"
          :label="`>${MAX_ENTRANCE_WINDOW_COUNT}`"
        />
        <span v-else class="font-semibold tabular-nums text-highlighted">
          {{ formatWalkOuts(row.original) }}
        </span>
      </template>

      <template #probabilities-cell="{ row }">
        <div v-if="row.original.correction" class="max-w-64 space-y-1 text-xs text-muted">
          <p class="wrap-break-word">{{ row.original.correction.reason }}</p>
          <p v-if="row.original.correction.alreadyIncluded && row.original.entryCount === null">
            Already included in the daily total
          </p>
        </div>
        <div v-else-if="row.original.status === 'scored'" class="space-y-1">
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span v-if="row.original.hasEntryConfidence !== null">
              Entry flag: {{ formatPercent(row.original.hasEntryConfidence) }}
            </span>
            <span v-if="row.original.entryCountConfidence !== null">
              Walk-ins: {{ formatPercent(row.original.entryCountConfidence) }}
            </span>
            <span v-if="row.original.exitCountConfidence !== null">
              Walk-outs: {{ formatPercent(row.original.exitCountConfidence) }}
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

    <div
      v-if="totalWindows > pageSize"
      class="mt-4 flex justify-center border-t border-default pt-4"
    >
      <UPagination
        as="nav"
        aria-label="Counting window pages"
        :page="page"
        :items-per-page="pageSize"
        :total="totalWindows"
        :sibling-count="2"
        :show-controls="false"
        show-edges
        size="md"
        :disabled="loading"
        :ui="{
          list: 'flex-wrap justify-center',
          item: 'size-8 justify-center rounded-md sm:size-9',
          ellipsis: 'size-8 justify-center rounded-md sm:size-9',
        }"
        @update:page="emit('update:page', $event)"
      />
    </div>

    <EntriesWindowCorrectionModal
      v-if="correctingWindow"
      :window="correctingWindow"
      @close="correctingWindow = null"
      @saved="onCorrected"
    />
  </UCard>
</template>
