<script setup lang="ts">
import { parseDate, type DateValue } from "@internationalized/date";

useHead({ title: "Daily Entries — Store Monitor" });

const route = useRoute();
const router = useRouter();
const toast = useToast();
const { user } = useUserSession();
const { status, forbidden, fetchStatus } = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

type PresetKey = "7d" | "30d" | "90d" | "month" | "all";
const presets: { value: PresetKey; label: string }[] = [
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "month", label: "Month" },
  { value: "all", label: "All" },
];

const fromDate = ref(shiftLocalDate(-29));
const toDate = ref(formatLocalDate());
const activePreset = ref<PresetKey | "">("30d");

const entries = ref<DailyCustomerEntry[]>([]);
const windowPageSize = 10;
const windows = ref<CountingWindowRecord[]>([]);
const windowPage = ref(1);
const windowsTotal = ref(0);
const windowFilter = ref<CountingWindowFilter | "all">("all");
const loadingWindows = ref(false);
const loading = ref(false);
const fetchError = ref<string | null>(null);
const windowsError = ref<string | null>(null);
let windowRequest = 0;

const modalOpen = ref(false);
const editingEntry = ref<DailyCustomerEntry | null>(null);

const rangeInvalid = computed(() =>
  Boolean(fromDate.value && toDate.value && fromDate.value > toDate.value),
);

const existingByDate = computed(() => new Map(entries.value.map((item) => [item.date, item])));
const cameraLabels = computed(
  () => new Map((status.value?.cameras ?? []).map((cam) => [cam.id, cam.label])),
);

const dateQuery = computed(() => ({
  from: fromDate.value || undefined,
  to: toDate.value || undefined,
}));

async function fetchEntries(page?: number) {
  if (!isAdmin.value || rangeInvalid.value) return;
  loading.value = true;
  fetchError.value = null;

  try {
    const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
    const [entriesRes] = await Promise.all([
      $fetch<ApiResponse<DailyCustomerEntry[]>>("/api/customer-entries", {
        query: dateQuery.value,
        headers,
      }),
      fetchWindows(page),
      ...(status.value ? [] : [fetchStatus()]),
    ]);
    if (!isSuccessResponse(entriesRes)) {
      fetchError.value = entriesRes.status.message || "Could not load daily entries.";
      return;
    }
    entries.value = entriesRes.data;
  } catch (err) {
    const parsed = extractApiError(err, "Could not load daily entries.");
    if (parsed.statusCode === 403) forbidden.value = true;
    fetchError.value = parsed.message;
  } finally {
    loading.value = false;
  }
}

async function fetchWindows(page?: number) {
  const request = ++windowRequest;
  const nextPage = page ?? 1;
  windowsError.value = null;
  if (page === undefined) {
    windows.value = [];
    windowsTotal.value = 0;
    windowPage.value = 1;
  }
  loadingWindows.value = isAdmin.value && !rangeInvalid.value;
  if (!loadingWindows.value) return;
  try {
    const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
    const res = await $fetch<ApiResponse<CountingWindowsPage>>("/api/counting-windows", {
      query: {
        ...dateQuery.value,
        status: windowFilter.value === "all" ? undefined : windowFilter.value,
        limit: windowPageSize,
        offset: (nextPage - 1) * windowPageSize,
      },
      headers,
    });
    if (request !== windowRequest) return;
    if (isSuccessResponse(res)) {
      const lastPage = Math.max(1, Math.ceil(res.data.total / windowPageSize));
      if (nextPage > lastPage) {
        await fetchWindows(lastPage);
        return;
      }
      windowPage.value = nextPage;
      windows.value = res.data.items;
      windowsTotal.value = res.data.total;
    } else {
      windowsError.value = res.status.message || "Could not load counting windows.";
    }
  } catch (err) {
    if (request !== windowRequest) return;
    const parsed = extractApiError(err, "Could not load counting windows.");
    if (parsed.statusCode === 403) forbidden.value = true;
    windowsError.value = parsed.message;
  } finally {
    if (request === windowRequest) loadingWindows.value = false;
  }
}

await fetchEntries();

function applyPreset(key: PresetKey) {
  activePreset.value = key;
  const now = new Date();
  const today = formatLocalDate(now);

  if (key === "all") {
    fromDate.value = "";
    toDate.value = "";
    return;
  }
  if (key === "month") {
    fromDate.value = `${today.slice(0, 7)}-01`;
    toDate.value = today;
    return;
  }
  const days = key === "7d" ? -6 : key === "30d" ? -29 : -89;
  fromDate.value = shiftLocalDate(days, now);
  toDate.value = today;
}

function onCustomRangeChange() {
  activePreset.value = "";
}

function toCalendarDate(value: string): DateValue | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

const fromDateValue = computed(() => toCalendarDate(fromDate.value));
const toDateValue = computed(() => toCalendarDate(toDate.value));

function updateFromDate(value: DateValue | null | undefined) {
  fromDate.value = value ? value.toString() : "";
  onCustomRangeChange();
}

function updateToDate(value: DateValue | null | undefined) {
  toDate.value = value ? value.toString() : "";
  onCustomRangeChange();
}

const [DefineDatePicker, DatePicker] = createReusableTemplate<{
  label: string;
  value: DateValue | null;
  update: (value: DateValue | null | undefined) => void;
}>();

watch([fromDate, toDate], () => {
  void (rangeInvalid.value ? fetchWindows() : fetchEntries());
});
watch(windowFilter, () => void fetchWindows());

watch(
  () => route.query.action,
  (action) => {
    if (action === "new" && isAdmin.value) {
      editingEntry.value = null;
      modalOpen.value = true;
      const { action: _, ...rest } = route.query;
      void router.replace({ query: rest });
    }
  },
  { immediate: true },
);

function openCreateModal() {
  editingEntry.value = null;
  modalOpen.value = true;
}

function openEditModal(entry: DailyCustomerEntry) {
  editingEntry.value = entry;
  modalOpen.value = true;
}

async function handleSaved() {
  await fetchEntries(windowPage.value);
}

async function handleReload(date: string) {
  await fetchEntries(windowPage.value);
  const updated = existingByDate.value.get(date) ?? null;
  if (updated && editingEntry.value?.date === date) {
    editingEntry.value = updated;
  }
}

const metrics = computed(() => {
  const list = entries.value;
  const total = list.reduce((sum, item) => sum + item.entries, 0);
  const average = list.length > 0 ? Math.round(total / list.length) : 0;
  const peakRow = list.reduce<DailyCustomerEntry | null>(
    (best, item) => (!best || item.entries > best.entries ? item : best),
    null,
  );
  const todayKey = formatLocalDate();
  const todayRow = existingByDate.value.get(todayKey);

  return [
    {
      label: "Total Entries",
      value: formatCompact(total),
      hint: `${formatNumber(total)} across ${list.length} day${list.length === 1 ? "" : "s"}`,
      icon: "i-lucide-users",
    },
    {
      label: "Daily Average",
      value: list.length > 0 ? formatNumber(average) : "—",
      hint: list.length > 0 ? "Mean per recorded day" : "No records in range",
      icon: "i-lucide-trending-up",
    },
    {
      label: "Peak Day",
      value: peakRow ? formatNumber(peakRow.entries) : "—",
      hint: peakRow ? formatCalendarDate(peakRow.date) : "No peak recorded",
      icon: "i-lucide-award",
    },
    {
      label: "Today",
      value: todayRow ? formatNumber(todayRow.entries) : "Not logged",
      hint: todayRow ? formatRelativeTime(todayRow.updatedAt) : todayKey,
      icon: "i-lucide-calendar-check",
      warn: !todayRow,
    },
  ];
});

function exportCsv() {
  if (entries.value.length === 0) return;
  const csv = buildEntriesCsv(entries.value);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const suffix =
    fromDate.value || toDate.value
      ? `${fromDate.value || "start"}-to-${toDate.value || "end"}`
      : "all";
  anchor.href = url;
  anchor.download = `daily-customer-entries-${suffix}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
  toast.add({
    title: "CSV exported",
    description: `${entries.value.length} row${entries.value.length === 1 ? "" : "s"} downloaded.`,
    color: "success",
    icon: "i-lucide-download",
  });
}
</script>

<template>
  <UDashboardPanel id="daily-entries">
    <template #header>
      <DefineDatePicker v-slot="{ label, value, update }">
        <UFormField
          :label="label"
          orientation="horizontal"
          class="flex-1"
          :ui="{ root: 'flex-col items-stretch gap-1 lg:flex-row lg:items-center lg:gap-2' }"
        >
          <UInputDate
            :model-value="value"
            locale="en-GB"
            size="sm"
            class="w-full lg:w-auto"
            @update:model-value="(next) => update(next as DateValue | null | undefined)"
          >
            <template #trailing>
              <UPopover>
                <UButton
                  color="neutral"
                  variant="link"
                  size="xs"
                  icon="i-lucide-calendar"
                  :aria-label="`Open ${label.toLowerCase()} calendar`"
                  class="px-0"
                />

                <template #content="{ close }">
                  <UCalendar
                    :model-value="value ?? undefined"
                    locale="en-GB"
                    class="p-2"
                    @update:model-value="
                      (next) => {
                        update(next as DateValue | undefined);
                        close();
                      }
                    "
                  />
                </template>
              </UPopover>
            </template>
          </UInputDate>
        </UFormField>
      </DefineDatePicker>

      <UDashboardNavbar title="Daily Entries" class="px-3 sm:px-6" :ui="{ title: 'block' }">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <template v-if="isAdmin">
            <CctvSessionToggle />
            <UTooltip text="Log Entries">
              <UButton
                icon="i-lucide-plus"
                color="neutral"
                variant="ghost"
                class="size-9 justify-center"
                @click="openCreateModal"
              />
            </UTooltip>
            <UTooltip text="Export CSV">
              <UButton
                icon="i-lucide-download"
                color="neutral"
                variant="ghost"
                class="size-9 justify-center"
                :disabled="entries.length === 0"
                @click="exportCsv"
              />
            </UTooltip>
            <UTooltip text="Refresh">
              <UButton
                icon="i-lucide-refresh-cw"
                color="neutral"
                variant="ghost"
                class="size-9 justify-center"
                :loading="loading"
                @click="fetchEntries()"
              />
            </UTooltip>
          </template>

          <UColorModeButton />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar
        v-if="isAdmin"
        :ui="{
          root: 'flex-wrap gap-x-4 gap-y-2 px-3 py-2 sm:px-6',
          right: 'min-w-0 max-w-full grow flex-wrap gap-2 sm:grow-0',
        }"
      >
        <template #left>
          <UToggleGroup
            :model-value="activePreset"
            :items="presets"
            type="single"
            size="xs"
            @update:model-value="
              (val) => {
                if (typeof val === 'string' && val) applyPreset(val as PresetKey);
              }
            "
          />
        </template>

        <template #right>
          <DatePicker label="From" :value="fromDateValue" :update="updateFromDate" />
          <DatePicker label="To" :value="toDateValue" :update="updateToDate" />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-7xl space-y-6 sm:p-6">
        <AdminAccessGate v-if="!isAdmin" />

        <template v-else>
          <UAlert
            v-if="rangeInvalid"
            color="warning"
            variant="subtle"
            icon="i-lucide-calendar-x"
            title="Invalid date range"
            description="The start date must be on or before the end date."
          />

          <UAlert
            v-else-if="fetchError"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="fetchError"
          />

          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard v-for="item in metrics" :key="item.label" v-bind="item" />
          </div>

          <EntriesChartPanel
            :entries="entries"
            :loading="loading"
            @edit="openEditModal"
            @create="openCreateModal"
          />

          <EntriesTablePanel :entries="entries" :loading="loading" @edit="openEditModal" />

          <EntriesWindowHistoryPanel
            v-model:filter="windowFilter"
            :windows="windows"
            :page="windowPage"
            :page-size="windowPageSize"
            :total-windows="windowsTotal"
            :camera-labels="cameraLabels"
            :loading="loadingWindows"
            :error="windowsError"
            @update:page="fetchWindows"
            @corrected="handleSaved"
          />

          <EntriesFormModal
            v-model:open="modalOpen"
            :initial-entry="editingEntry"
            :existing-by-date="existingByDate"
            @saved="handleSaved"
            @reload="handleReload"
          />
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
