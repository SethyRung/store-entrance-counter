<script setup lang="ts">
import type { CountingAction } from "#shared/types/counter";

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
    if (next.cameraId && !selectedCameraId.value) {
      selectedCameraId.value = next.cameraId;
      return;
    }
    const first = next.cameras[0]?.id ?? "";
    if (!selectedCameraId.value || !next.cameras.some((cam) => cam.id === selectedCameraId.value)) {
      selectedCameraId.value = next.cameraId ?? first;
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
  const latest = current?.latest;
  const visibleValue = latest ? (latest.overLimit ? ">100" : String(latest.count ?? 0)) : "—";
  const visibleHint = latest
    ? `${formatRelativeTime(latest.capturedAt, now.value.getTime())} · ${current?.countMode ?? "mock"}`
    : current?.state === "running"
      ? "Waiting for first sample…"
      : "Start worker to sample frames";

  const stateValue = current?.state
    ? `${current.state.slice(0, 1).toUpperCase()}${current.state.slice(1)}`
    : "Idle";
  const activeCameraLabel = current?.cameraId
    ? (current.cameras.find((cam) => cam.id === current.cameraId)?.label ?? current.cameraId)
    : null;
  const stateHint = activeCameraLabel
    ? `Camera: ${activeCameraLabel}`
    : current?.cameras.length
      ? "Ready to start"
      : "No camera selected";

  const confValue = latest
    ? latest.countConfidence !== null
      ? formatPercent(latest.countConfidence)
      : formatPercent(latest.overLimitConfidence)
    : "—";
  const confHint = latest
    ? latest.overLimit
      ? "Over-limit check confidence"
      : "Gemini Decisions score confidence"
    : "No sampled frame yet";

  const totalCameras = current?.cameras.length ?? 0;
  const liveCount = current?.cameras.filter((cam) => cam.status === "live").length ?? 0;

  return [
    {
      label: "Visible Now",
      value: visibleValue,
      hint: visibleHint,
      icon: "i-lucide-users",
      warn: Boolean(current?.countError || latest?.overLimit),
    },
    {
      label: "Worker State",
      value: stateValue,
      hint: stateHint,
      icon: "i-lucide-activity",
      warn: current?.state === "paused",
    },
    {
      label: "Confidence",
      value: confValue,
      hint: confHint,
      icon: "i-lucide-gauge",
    },
    {
      label: "Cameras",
      value: String(totalCameras),
      hint: totalCameras ? `${liveCount} streaming live` : "Check app_settings",
      icon: "i-lucide-cctv",
      warn: totalCameras === 0,
    },
  ];
});

async function handleControl(action: CountingAction, cameraId?: string) {
  const res = await sendControl(action, cameraId);
  if (!res.ok) {
    toast.add({
      title: `Could not ${action} counting`,
      description: res.error.message,
      color: "error",
      icon: "i-lucide-circle-alert",
    });
    return;
  }
  const toastCamera = res.data.cameraId
    ? (res.data.cameras.find((cam) => cam.id === res.data.cameraId)?.label ?? res.data.cameraId)
    : null;
  toast.add({
    title: `Worker ${res.data.state ?? action}`,
    description: toastCamera ? `Camera: ${toastCamera}` : undefined,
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

          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard v-for="item in metrics" :key="item.label" v-bind="item" />
          </div>

          <div class="grid gap-6 lg:grid-cols-12">
            <div class="lg:col-span-8">
              <CctvPreviewPanel v-model:selected-camera-id="selectedCameraId" :status="status" />
            </div>

            <div class="space-y-6 lg:col-span-4">
              <CctvControlsPanel
                v-model:selected-camera-id="selectedCameraId"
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
