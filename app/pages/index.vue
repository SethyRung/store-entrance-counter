<script setup lang="ts">
import { formatTimestamp } from "~~/shared/utils/export";
import { exportEventsCsv, exportSessionReportJson } from "~/utils/download";

const counter = useEntranceCounter();
const queueStore = useVideoQueue();
const automation = useAutomationRules();

const engineOptions = computed(() => [
  {
    label: "Gemini Decision 2",
    value: "gemini",
    disabled: counter.geminiConfigured.value === false,
  },
  {
    label: "Local Simulator",
    value: "simulator",
  },
]);

const occupancyLimit = computed(() => automation.getRuleThreshold("high_occupancy", 10));

const occupancyPct = computed(() =>
  Math.min(
    100,
    Math.round((counter.liveOccupancy.value / Math.max(1, occupancyLimit.value)) * 100),
  ),
);

const rightTabs = [
  { label: "Event Stream", slot: "events", icon: "i-lucide-activity" },
  { label: "Automations", slot: "automations", icon: "i-lucide-zap" },
  { label: "Traffic Chart", slot: "chart", icon: "i-lucide-bar-chart-2" },
];

const exportItems = [
  [
    {
      label: "Export CSV",
      icon: "i-lucide-file-spreadsheet",
      onSelect: () => exportEventsCsv(counter.events.value),
    },
    {
      label: "Export JSON Report",
      icon: "i-lucide-file-json",
      onSelect: () => {
        const videoName = queueStore.activeVideo.value?.name ?? "session";
        exportSessionReportJson(
          counter.buildSummary(videoName),
          counter.events.value,
          automation.logs.value,
        );
      },
    },
  ],
];
</script>

<template>
  <UDashboardPanel id="live-monitor">
    <template #header>
      <UDashboardNavbar title="Live Entrance Monitor">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <USelect
            v-model="counter.engineMode.value"
            :items="engineOptions"
            size="sm"
            class="w-44"
          />

          <UDropdownMenu :items="exportItems">
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              icon="i-lucide-download"
              label="Export"
              :disabled="counter.events.value.length === 0"
            />
          </UDropdownMenu>

          <UButton
            size="sm"
            color="neutral"
            variant="ghost"
            icon="i-lucide-rotate-ccw"
            label="Reset"
            @click="counter.resetSession()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4">
        <UAlert
          v-if="counter.lastError.value"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-circle"
          title="Analysis Error"
          :description="counter.lastError.value"
          :close="{ onClick: () => (counter.lastError.value = null) }"
        />

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <UCard>
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-muted">Total Entries</span>
              <UIcon name="i-lucide-arrow-down-right" class="size-4 text-success" />
            </div>
            <p class="mt-2 text-2xl font-semibold text-highlighted">
              {{ counter.totalEntries.value }}
            </p>
            <p class="mt-1 text-xs text-muted">
              Across {{ counter.windowsAnalyzed.value }} analyzed windows
            </p>
          </UCard>

          <UCard>
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-muted">Total Exits</span>
              <UIcon name="i-lucide-arrow-up-right" class="size-4 text-warning" />
            </div>
            <p class="mt-2 text-2xl font-semibold text-highlighted">
              {{ counter.totalExits.value }}
            </p>
            <p class="mt-1 text-xs text-muted">
              Skipped {{ counter.windowsSkipped.value }} idle windows
            </p>
          </UCard>

          <UCard>
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-muted">Live Occupancy</span>
              <UBadge
                :color="counter.liveOccupancy.value >= occupancyLimit ? 'warning' : 'primary'"
                variant="subtle"
                size="xs"
                :label="`Limit ${occupancyLimit}`"
              />
            </div>
            <div class="mt-2 flex items-baseline justify-between">
              <p class="text-2xl font-semibold text-highlighted">
                {{ counter.liveOccupancy.value }}
              </p>
              <span class="text-xs text-muted">Peak: {{ counter.peakOccupancy.value }}</span>
            </div>
            <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="counter.liveOccupancy.value >= occupancyLimit ? 'bg-warning' : 'bg-primary'"
                :style="{ width: `${occupancyPct}%` }"
              />
            </div>
          </UCard>

          <UCard>
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-muted">Decision Telemetry</span>
              <UIcon name="i-lucide-sparkles" class="size-4 text-secondary" />
            </div>
            <p class="mt-2 text-2xl font-semibold text-highlighted">
              {{ counter.avgLatencyMs.value
              }}<span class="ml-1 text-sm font-normal text-muted">ms</span>
            </p>
            <p class="mt-1 text-xs text-muted">
              Conf {{ Math.round(counter.avgConfidence.value * 100) }}% · 0 output tokens
            </p>
          </UCard>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div class="space-y-4 lg:col-span-7">
            <VideoMonitor />

            <UCard v-if="queueStore.queue.value.length > 0">
              <template #header>
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <UIcon name="i-lucide-list-video" class="size-4 text-muted" />
                    <span class="text-sm font-medium text-highlighted">Video Queue</span>
                    <UBadge
                      color="neutral"
                      variant="subtle"
                      size="xs"
                      :label="String(queueStore.queue.value.length)"
                    />
                  </div>
                  <UButton
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    label="Clear"
                    @click="queueStore.clearQueue()"
                  />
                </div>
              </template>

              <div class="space-y-2">
                <div
                  v-for="item in queueStore.queue.value"
                  :key="item.id"
                  class="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors"
                  :class="
                    item.id === queueStore.activeVideoId.value
                      ? 'border-primary/50 bg-primary/5'
                      : 'border-default bg-elevated/40'
                  "
                >
                  <button
                    type="button"
                    class="flex min-w-0 flex-1 items-center gap-2 text-left"
                    @click="queueStore.selectVideo(item.id)"
                  >
                    <UIcon
                      :name="item.source === 'demo' ? 'i-lucide-radio' : 'i-lucide-file-video'"
                      class="size-4 shrink-0 text-primary"
                    />
                    <span class="truncate font-medium text-highlighted">{{ item.name }}</span>
                    <UBadge
                      :color="
                        item.status === 'active'
                          ? 'primary'
                          : item.status === 'completed'
                            ? 'success'
                            : 'neutral'
                      "
                      variant="subtle"
                      size="xs"
                      :label="item.status"
                    />
                  </button>

                  <div class="flex items-center gap-2 shrink-0">
                    <span class="font-mono text-muted"
                      >+{{ item.entries }} / -{{ item.exits }}</span
                    >
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      icon="i-lucide-x"
                      @click="queueStore.removeVideo(item.id)"
                    />
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <div class="lg:col-span-5">
            <UCard class="h-full">
              <UTabs :items="rightTabs" class="w-full">
                <template #events>
                  <div class="pt-3">
                    <EventStreamCard
                      :events="counter.events.value"
                      @approve="counter.approveEvent"
                      @adjust="counter.adjustEvent"
                    />
                  </div>
                </template>

                <template #automations>
                  <div class="space-y-2.5 pt-3">
                    <div
                      v-if="automation.logs.value.length === 0"
                      class="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-default p-4 text-center"
                    >
                      <UIcon name="i-lucide-zap" class="mb-2 size-6 text-muted" />
                      <p class="text-sm font-medium text-default">No automations triggered yet</p>
                      <p class="text-xs text-muted">
                        Alerts & webhooks appear here when thresholds trigger.
                      </p>
                    </div>

                    <div v-else class="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                      <div
                        v-for="log in automation.logs.value.slice(0, 25)"
                        :key="log.id"
                        class="rounded-lg border border-default bg-elevated/60 p-2.5 text-xs space-y-1"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-medium text-highlighted">{{ log.ruleName }}</span>
                          <UBadge
                            :color="log.severity"
                            variant="subtle"
                            size="xs"
                            :label="formatTimestamp(log.videoTimestampSec)"
                          />
                        </div>
                        <p class="text-muted">{{ log.message }}</p>
                      </div>
                    </div>
                  </div>
                </template>

                <template #chart>
                  <div class="pt-3">
                    <TrafficChart :events="counter.events.value" />
                  </div>
                </template>
              </UTabs>
            </UCard>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
