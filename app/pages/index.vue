<script setup lang="ts">
useHead({ title: "Live Monitor — Entrance Counter" });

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
const selectedCameraId = ref("");
const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 15_000) });

await fetchStatus();

watch(
  status,
  (next) => {
    if (!next) return;
    const first = next.cameras[0]?.id ?? "";
    if (!selectedCameraId.value || !next.cameras.some((cam) => cam.id === selectedCameraId.value)) {
      selectedCameraId.value = first;
    }
  },
  { immediate: true },
);

onMounted(() => {
  if (isAdmin.value) startStream();
});

onBeforeUnmount(() => {
  stopStream();
});

const metrics = computed(() => {
  const current = status.value;
  const win = current?.latestWindow;
  const totalCameras = current?.cameras.length ?? 0;
  const enabledCameras = current?.cameras.filter((cam) => cam.enabledForCounting).length ?? 0;
  const liveCount = current?.cameras.filter((cam) => cam.status === "live").length ?? 0;
  const calibratedCount =
    current?.cameras.filter((cam) => cam.enabledForCounting && cam.calibrated).length ?? 0;

  const todayValue =
    current?.todayEntries !== null && current?.todayEntries !== undefined
      ? formatNumber(current.todayEntries)
      : "—";
  const todayHint = current?.config
    ? `Timezone: ${current.config.storeTimezone}`
    : "Store-local daily walk-ins";
  const todayExits = current?.todayExits ?? null;

  const windowValue = win ? (win.status === "scored" ? formatWindowTraffic(win) : win.status) : "—";
  const windowHint = win
    ? `${formatClockTime(win.windowStart)}–${formatClockTime(win.windowEnd)} · ${win.cameraIds.length} angle(s)`
    : current?.state === "running"
      ? "Recording first clip window…"
      : "Start worker to score windows";

  const stateValue = current?.state
    ? `${current.state.slice(0, 1).toUpperCase()}${current.state.slice(1)}`
    : "Idle";
  const queueHint = current?.queue
    ? `${current.queue.active} active · ${current.queue.pending} queued`
    : "Ready to start";

  return [
    {
      label: "Today's Walk-Ins",
      value: todayValue,
      hint: todayHint,
      icon: "i-lucide-door-open",
    },
    {
      label: "Today's Walk-Outs",
      value: todayExits === null ? "—" : formatNumber(todayExits),
      hint: "Store-local daily walk-outs",
      icon: "i-lucide-log-out",
    },
    {
      label: "Last Window",
      value: windowValue,
      hint: windowHint,
      icon: "i-lucide-users",
      warn: Boolean(
        current?.countError || win?.overLimit || win?.exitOverLimit || win?.status === "error",
      ),
    },
    {
      label: "Worker State",
      value: stateValue,
      hint: queueHint,
      icon: "i-lucide-activity",
      warn: current?.state === "paused",
    },
    {
      label: "Entrance Cameras",
      value: `${enabledCameras}/${totalCameras}`,
      hint: totalCameras ? `${liveCount} live · ${calibratedCount} calibrated` : "Check Settings",
      icon: "i-lucide-cctv",
      warn: enabledCameras === 0,
    },
  ];
});

async function handleControl(action: CountingAction) {
  const res = await sendControl(action);
  if (!res.ok) {
    toast.add({
      title: `Could not ${action} counting`,
      description: res.error.message,
      color: "error",
      icon: "i-lucide-circle-alert",
    });
    return;
  }
  toast.add({
    title: `Worker ${res.data.state ?? action}`,
    description: `${res.data.cameras.filter((c) => c.enabledForCounting).length} entrance camera(s) configured.`,
    color: "success",
    icon: "i-lucide-check",
  });
}
</script>

<template>
  <UDashboardPanel id="live-monitor">
    <template #header>
      <UDashboardNavbar title="Live Monitor">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <UButton
            v-if="isAdmin"
            icon="i-lucide-refresh-cw"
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

          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <CctvOccupancyCard
              :occupancy="status?.estimatedOccupancy ?? null"
              :capacity="status?.config.storeCapacity ?? null"
            />
            <MetricCard v-for="item in metrics" :key="item.label" v-bind="item" />
          </div>

          <div class="grid gap-6 lg:grid-cols-12">
            <div class="lg:col-span-8">
              <CctvPreviewPanel v-model:selected-camera-id="selectedCameraId" :status="status" />
            </div>

            <div class="space-y-6 lg:col-span-4">
              <CctvControlsPanel
                :status="status"
                :controlling="controlling"
                @control="handleControl"
              />
              <CctvTelemetryPanel :status="status" />
            </div>
          </div>

          <CctvCameraList
            :status="status"
            :selected-camera-id="selectedCameraId"
            @select="(id) => (selectedCameraId = id)"
          />
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
