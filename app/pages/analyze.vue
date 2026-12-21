<script setup lang="ts">
import type { ImageAnalysisEntry } from "#shared/types/counter";

useHead({ title: "Image Count — Entrance Counter" });

const { user } = useUserSession();
const { forbidden } = useCctvStatus();
const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

const history = ref<ImageAnalysisEntry[]>([]);
const active = ref<ImageAnalysisEntry | null>(null);

function handleCompleted(entry: ImageAnalysisEntry) {
  active.value = entry;
  history.value = [entry, ...history.value].slice(0, 10);
}
</script>

<template>
  <UDashboardPanel id="image-count">
    <template #header>
      <UDashboardNavbar title="Image Count">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <UBadge
            v-if="isAdmin && active?.mode"
            :color="active.mode === 'live' ? 'primary' : 'neutral'"
            variant="subtle"
            :label="`X-Count-Mode: ${active.mode}`"
            class="hidden sm:inline-flex"
          />
          <UColorModeButton />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
        <AdminAccessGate v-if="!isAdmin" />

        <template v-else>
          <div class="grid items-stretch gap-6 lg:grid-cols-12">
            <div class="lg:col-span-7">
              <AnalyzeUploadPanel @completed="handleCompleted" />
            </div>
            <div class="lg:col-span-5">
              <AnalyzeResultPanel :active="active" />
            </div>
          </div>

          <AnalyzeHistoryPanel
            :active="active"
            :history="history"
            @select="(entry) => (active = entry)"
          />
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
