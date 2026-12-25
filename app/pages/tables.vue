<script setup lang="ts">
useHead({ title: "Table Diary — Store Monitor" });

const toast = useToast();
const { user } = useUserSession();
const {
  status,
  loading,
  controlling,
  forbidden,
  error,
  fetchStatus,
  sendControl,
  startStream,
  stopStream,
} = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

await fetchStatus();

const isRunning = computed(() => status.value?.state === "running");
const tables = computed(() => status.value?.tables ?? null);
// States from before a stop are no longer true, so don't show them as current.
const zones = computed(() =>
  (tables.value?.zones ?? []).map((zone) =>
    isRunning.value ? zone : { ...zone, state: null, since: null, people: null },
  ),
);

const cameraItems = computed(() =>
  (status.value?.cameras ?? [])
    .filter((camera) => zones.value.some((zone) => zone.cameraId === camera.id))
    .map((camera) => ({ label: camera.label, value: camera.id })),
);
const chosenCameraId = ref("");
const camera = computed(
  () =>
    cameraItems.value.find((item) => item.value === chosenCameraId.value) ?? cameraItems.value[0],
);
const cameraZones = computed(() =>
  zones.value.filter((zone) => zone.cameraId === camera.value?.value),
);

const metrics = computed(() => {
  const stats = tables.value?.stats;
  const minutes = (ms: number | null | undefined) =>
    ms === null || ms === undefined ? "—" : `${(ms / 60_000).toFixed(1)} min`;
  const count = stats?.cleanedCount ?? 0;
  return [
    {
      label: "Average Time to Clean",
      value: minutes(stats?.averageCleanMs),
      hint: count ? `${count} cleaning${count === 1 ? "" : "s"} today` : "No cleanings yet today",
      icon: "i-lucide-timer",
    },
    {
      label: "Longest Wait",
      value: minutes(stats?.longestCleanMs),
      hint: "From customers leaving to a clean table",
      icon: "i-lucide-hourglass",
    },
    {
      label: "Dirty While Queuing",
      value: minutes(stats?.dirtyWhileQueuedMs),
      hint: "Time a table needed cleaning while people waited",
      icon: "i-lucide-users",
    },
  ];
});

const sessionNotice = computed(() => {
  if (!status.value || isRunning.value) return null;
  const isPaused = status.value.state === "paused";
  return {
    title: isPaused ? "Monitoring is paused" : "Monitoring is stopped",
    action: isPaused ? ("resume" as const) : ("start" as const),
  };
});

async function handleControl(action: CountingAction) {
  const res = await sendControl(action);
  if (res.ok) return;
  toast.add({
    title: `Could not ${action} monitoring`,
    description: res.error.message,
    color: "error",
    icon: "i-lucide-circle-alert",
  });
}

onMounted(() => {
  if (isAdmin.value) startStream();
});
onBeforeUnmount(stopStream);
</script>

<template>
  <UDashboardPanel id="table-diary">
    <template #header>
      <UDashboardNavbar title="Table Diary">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <UButton
            v-if="isAdmin"
            icon="i-lucide-refresh-cw"
            aria-label="Refresh"
            color="neutral"
            variant="ghost"
            :loading="loading"
            @click="fetchStatus()"
          />
          <UColorModeButton />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
        <AdminAccessGate v-if="!isAdmin" />

        <template v-else>
          <UAlert
            v-if="error"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="error"
          />

          <UEmpty
            v-if="status && !zones.length"
            icon="i-lucide-utensils"
            title="No tables set up"
            description="Open a camera in Settings, choose Set Up Tables, then outline each table and the queue."
            :actions="[{ label: 'Open Settings', icon: 'i-lucide-settings', to: '/settings' }]"
          />

          <template v-else-if="status && tables && camera">
            <UAlert
              v-if="sessionNotice"
              color="neutral"
              variant="subtle"
              icon="i-lucide-circle-pause"
              :title="sessionNotice.title"
              description="Table states update only while monitoring runs. This also controls entrance counting."
              orientation="horizontal"
              :actions="[
                {
                  label: sessionNotice.action === 'resume' ? 'Resume' : 'Start',
                  icon: 'i-lucide-play',
                  color: 'primary',
                  loading: controlling,
                  onClick: () => handleControl(sessionNotice!.action),
                },
              ]"
            />
            <UAlert
              v-else-if="tables.error"
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              title="The last check had a problem"
              :description="tables.error"
            />

            <div class="grid gap-6 lg:grid-cols-12">
              <div class="space-y-3 lg:col-span-8">
                <USelect
                  v-if="cameraItems.length > 1"
                  :model-value="camera.value"
                  :items="cameraItems"
                  aria-label="Camera"
                  class="min-w-40"
                  @update:model-value="chosenCameraId = $event"
                />
                <CctvLiveFrame :camera-id="camera.value" :camera-label="camera.label">
                  <template #overlay="{ aspectRatio }">
                    <TablesZoneOverlay :zones="cameraZones" :aspect-ratio="aspectRatio" />
                  </template>
                </CctvLiveFrame>
              </div>

              <TablesStatusPanel
                class="lg:col-span-4"
                :zones="zones"
                :last-check-at="tables.lastCheckAt"
                :time-zone="status.config.storeTimezone"
              />
            </div>

            <div class="grid gap-4 sm:grid-cols-3">
              <MetricCard v-for="item in metrics" :key="item.label" v-bind="item" />
            </div>
          </template>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
