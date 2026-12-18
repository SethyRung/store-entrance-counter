<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import type { CrossingEvent } from "~~/shared/types/counter";
import { formatTimestamp } from "~~/shared/utils/export";
import { exportEventsCsv, exportSessionReportJson } from "~/utils/download";

const counter = useEntranceCounter();
const queueStore = useVideoQueue();
const automation = useAutomationRules();

const filterMode = ref<"all" | "review" | "crossings">("all");
const editingEvent = ref<CrossingEvent | null>(null);
const isEditOpen = ref(false);

const filterOptions = [
  { label: "All Windows", value: "all" },
  { label: "Needs Review", value: "review" },
  { label: "With Crossings Only", value: "crossings" },
];

const filteredEvents = computed(() => {
  return counter.events.value.filter((e) => {
    if (filterMode.value === "review") return e.needsReview && e.reviewStatus === "pending";
    if (filterMode.value === "crossings") return e.entries > 0 || e.exits > 0;
    return true;
  });
});

const columns: TableColumn<CrossingEvent>[] = [
  { accessorKey: "windowStartSec", header: "Window" },
  { accessorKey: "videoName", header: "Video" },
  { accessorKey: "entries", header: "Entries" },
  { accessorKey: "exits", header: "Exits" },
  { accessorKey: "occupancyAfter", header: "Occupancy" },
  { accessorKey: "entryConfidence", header: "Confidence" },
  { accessorKey: "reviewStatus", header: "Status" },
  { id: "actions", header: "" },
];

const openAdjust = (evt: CrossingEvent) => {
  editingEvent.value = evt;
  isEditOpen.value = true;
};

const saveAdjust = (id: string, entries: number, exits: number) => {
  counter.adjustEvent(id, entries, exits);
};

const exportCsv = () => exportEventsCsv(counter.events.value);

const exportJson = () => {
  const videoName = queueStore.activeVideo.value?.name ?? "session";
  exportSessionReportJson(
    counter.buildSummary(videoName),
    counter.events.value,
    automation.logs.value,
  );
};
</script>

<template>
  <UDashboardPanel id="reports">
    <template #header>
      <UDashboardNavbar title="Reports & Review">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            icon="i-lucide-file-spreadsheet"
            label="Export CSV"
            :disabled="counter.events.value.length === 0"
            @click="exportCsv"
          />
          <UButton
            size="sm"
            color="primary"
            variant="soft"
            icon="i-lucide-file-json"
            label="Export JSON"
            :disabled="counter.events.value.length === 0"
            @click="exportJson"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <USelect v-model="filterMode" :items="filterOptions" size="sm" class="w-48" />
        </template>

        <template #right>
          <div class="flex items-center gap-3 text-xs text-muted">
            <span
              >Analyzed:
              <strong class="text-default">{{ counter.windowsAnalyzed.value }}</strong></span
            >
            <span
              >Pending review:
              <strong class="text-default">{{ counter.pendingReviewCount.value }}</strong></span
            >
            <span
              >Input tokens:
              <strong class="text-default">{{
                counter.totalInputTokens.value.toLocaleString()
              }}</strong></span
            >
          </div>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="space-y-4">
        <UCard>
          <TrafficChart :events="counter.events.value" />
        </UCard>

        <UCard>
          <UTable :data="filteredEvents" :columns="columns">
            <template #windowStartSec-cell="{ row }">
              <span class="font-mono text-xs">
                {{ formatTimestamp(row.original.windowStartSec) }}–{{
                  formatTimestamp(row.original.windowEndSec)
                }}
              </span>
            </template>

            <template #videoName-cell="{ row }">
              <span class="max-w-48 truncate block text-xs text-default">
                {{ row.original.videoName }}
              </span>
            </template>

            <template #entries-cell="{ row }">
              <UBadge
                :color="row.original.entries > 0 ? 'success' : 'neutral'"
                variant="subtle"
                size="xs"
                :label="`+${row.original.entries}`"
              />
            </template>

            <template #exits-cell="{ row }">
              <UBadge
                :color="row.original.exits > 0 ? 'warning' : 'neutral'"
                variant="subtle"
                size="xs"
                :label="`-${row.original.exits}`"
              />
            </template>

            <template #entryConfidence-cell="{ row }">
              <span class="font-mono text-xs">
                {{
                  Math.round(
                    ((row.original.entryConfidence + row.original.exitConfidence) / 2) * 100,
                  )
                }}%
              </span>
            </template>

            <template #reviewStatus-cell="{ row }">
              <UBadge
                :color="
                  row.original.reviewStatus === 'pending'
                    ? 'warning'
                    : row.original.reviewStatus === 'adjusted'
                      ? 'info'
                      : 'success'
                "
                variant="subtle"
                size="xs"
                :label="row.original.reviewStatus"
              />
            </template>

            <template #actions-cell="{ row }">
              <div class="flex items-center justify-end gap-1">
                <UButton
                  v-if="row.original.reviewStatus === 'pending'"
                  size="xs"
                  color="primary"
                  variant="ghost"
                  label="Approve"
                  @click="counter.approveEvent(row.original.id)"
                />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  label="Adjust"
                  @click="openAdjust(row.original)"
                />
              </div>
            </template>
          </UTable>
        </UCard>

        <AdjustEventModal
          v-model:open="isEditOpen"
          :event="editingEvent"
          description="Modify entry or exit count for this window; occupancy recalculates across all subsequent events."
          @save="saveAdjust"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
