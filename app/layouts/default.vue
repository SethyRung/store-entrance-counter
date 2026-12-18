<script setup lang="ts">
import type { NavigationMenuItem } from "@nuxt/ui";

const counter = useEntranceCounter();
const automation = useAutomationRules();

onMounted(() => {
  if (counter.geminiConfigured.value === null) {
    counter.checkHealth();
  }
});

const navItems = computed<NavigationMenuItem[][]>(() => [
  [
    {
      label: "Live Monitor",
      icon: "i-lucide-video",
      to: "/",
    },
    {
      label: "Reports & Review",
      icon: "i-lucide-bar-chart-3",
      to: "/reports",
      badge:
        counter.pendingReviewCount.value > 0 ? String(counter.pendingReviewCount.value) : undefined,
    },
    {
      label: "Automations",
      icon: "i-lucide-zap",
      to: "/automations",
      badge: automation.logs.value.length > 0 ? String(automation.logs.value.length) : undefined,
    },
  ],
]);
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible resizable :min-size="14" :default-size="18" :max-size="24">
      <template #header="{ collapsed }">
        <div
          class="flex w-full items-center gap-2.5 overflow-hidden py-1"
          :class="collapsed ? 'justify-center' : ''"
        >
          <div
            class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary"
          >
            <UIcon name="i-lucide-scan-eye" class="size-4.5" />
          </div>
          <div v-if="!collapsed" class="min-w-0">
            <p class="truncate text-sm font-semibold text-highlighted">Entrance Counter</p>
            <p class="truncate text-xs text-muted">CCTV + Decision 2</p>
          </div>
        </div>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu :collapsed="collapsed" :items="navItems" orientation="vertical" />
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex w-full items-center gap-2"
          :class="collapsed ? 'justify-center' : 'justify-between'"
        >
          <UBadge
            v-if="!collapsed"
            :color="counter.engineMode.value === 'gemini' ? 'primary' : 'warning'"
            variant="subtle"
            size="sm"
            :icon="counter.engineMode.value === 'gemini' ? 'i-lucide-sparkles' : 'i-lucide-cpu'"
            :label="counter.engineMode.value === 'gemini' ? 'gemini-decision-2' : 'Simulator Mode'"
          />
          <UColorModeButton size="sm" />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
