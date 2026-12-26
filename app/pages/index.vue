<script setup lang="ts">
useHead({ title: "Live Monitor — Store Monitor" });

const { user } = useUserSession();
const { status, loading, forbidden, error, fetchStatus } = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);
const selectedCameraId = ref("");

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
</script>

<template>
  <UDashboardPanel id="live-monitor">
    <template #header>
      <UDashboardNavbar title="Live Monitor">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <CctvSessionToggle v-if="isAdmin" />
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

          <CctvStatusAlerts v-if="status" :status="status" />

          <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <CctvPreviewPanel v-model:selected-camera-id="selectedCameraId" :status="status" />

            <CctvCustomersCard
              :occupancy="status?.estimatedOccupancy ?? null"
              :capacity="status?.config.storeCapacity ?? null"
              :walk-ins="status?.todayEntries ?? null"
              :walk-outs="status?.todayExits ?? null"
              :orders="status?.orders.configured ? status.orders : null"
            />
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
