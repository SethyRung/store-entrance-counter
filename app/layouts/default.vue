<script setup lang="ts">
import type { NavigationMenuItem } from "@nuxt/ui";

const { user, signOut } = useUserSession();

const navItems = computed<NavigationMenuItem[][]>(() => [
  [
    {
      label: "Live Monitor",
      icon: "i-lucide-video",
      to: "/",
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
        <div v-if="user" class="flex w-full items-center justify-between gap-2">
          <span v-if="!collapsed" class="truncate text-sm">{{ user.name }}</span>
          <UButton
            icon="i-lucide-log-out"
            variant="ghost"
            aria-label="Sign out"
            @click="signOut()"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
