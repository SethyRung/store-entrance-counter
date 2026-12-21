<script setup lang="ts">
import type { DailyCustomerEntry } from "#shared/types/counter";
import type { TableColumn } from "@nuxt/ui";

const props = defineProps<{
  entries: DailyCustomerEntry[];
  loading?: boolean;
}>();

const emit = defineEmits<{
  edit: [entry: DailyCustomerEntry];
}>();

const globalFilter = ref<string | undefined>("");

const descendingEntries = computed(() => [...props.entries].reverse());
const peak = computed(() => props.entries.reduce((max, item) => Math.max(max, item.entries), 0));

const columns: TableColumn<DailyCustomerEntry>[] = [
  { accessorKey: "date", header: "Date" },
  {
    accessorKey: "entries",
    header: "Entries",
    meta: { class: { th: "text-right", td: "text-right" } },
  },
  { accessorKey: "updatedAt", header: "Updated" },
  { id: "actions" },
];

function rowId(row: { date?: string }) {
  return row.date ?? "";
}

function shareWidth(entries: number): string {
  if (peak.value <= 0 || entries <= 0) return "0%";
  return `${Math.max(4, Math.round((entries / peak.value) * 100))}%`;
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Daily Records</h2>
          <p class="text-xs text-muted">
            {{
              entries.length === 0
                ? "Confirmed customer entries per store-local day."
                : `${entries.length} day${entries.length === 1 ? "" : "s"} · Click any row to edit`
            }}
          </p>
        </div>

        <UInput
          v-model="globalFilter"
          icon="i-lucide-search"
          placeholder="Filter date…"
          size="sm"
          class="w-48"
        />
      </div>
    </template>

    <UTable
      v-model:global-filter="globalFilter"
      :data="descendingEntries"
      :columns="columns"
      :loading="loading"
      :get-row-id="rowId"
      empty="No daily entry totals recorded for this range."
      class="w-full"
      @select="(_e, row) => emit('edit', row.original)"
    >
      <template #date-cell="{ row }">
        <div class="flex items-center gap-2.5">
          <UIcon name="i-lucide-calendar" class="size-4 shrink-0 text-muted" />
          <div>
            <p class="font-medium text-highlighted">{{ row.original.date }}</p>
            <p class="text-xs text-muted">{{ formatCalendarDate(row.original.date) }}</p>
          </div>
        </div>
      </template>

      <template #entries-cell="{ row }">
        <div class="flex items-center justify-end gap-3">
          <div class="hidden h-2 w-24 overflow-hidden rounded-full bg-accented sm:block">
            <div
              class="h-full rounded-full bg-primary"
              :style="{ width: shareWidth(row.original.entries) }"
            />
          </div>
          <span class="min-w-12 font-semibold tabular-nums text-highlighted">
            {{ formatNumber(row.original.entries) }}
          </span>
        </div>
      </template>

      <template #updatedAt-cell="{ row }">
        <UTooltip :text="formatDateTime(row.original.updatedAt)">
          <span class="text-sm text-muted">{{ formatRelativeTime(row.original.updatedAt) }}</span>
        </UTooltip>
      </template>

      <template #actions-cell="{ row }">
        <div class="flex justify-end" @click.stop>
          <UButton
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="emit('edit', row.original)"
          />
        </div>
      </template>
    </UTable>
  </UCard>
</template>
