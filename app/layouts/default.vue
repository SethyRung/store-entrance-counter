<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from "@nuxt/ui";

const { user, signOut } = useUserSession();
const { status, forbidden, startStream, stopStream } = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

// The Start/Stop button and Live badge appear on every page.
onMounted(() => {
  if (isAdmin.value) startStream();
});
onBeforeUnmount(stopStream);

const liveBadge = computed(() => {
  if (!isAdmin.value) return undefined;
  if (status.value?.state === "running") {
    return { label: "Live", color: "success" as const, variant: "subtle" as const };
  }
  return undefined;
});

const navItems = computed<NavigationMenuItem[][]>(() => [
  [
    {
      label: "Live Monitor",
      icon: "i-lucide-video",
      to: "/",
      badge: liveBadge.value,
    },
    {
      label: "Table Diary",
      icon: "i-lucide-utensils",
      to: "/tables",
    },
    {
      label: "Daily Entries",
      icon: "i-lucide-calendar-check",
      to: "/entries",
    },
  ],
  [
    {
      label: "Settings",
      icon: "i-lucide-settings",
      to: "/settings",
    },
  ],
]);

const userMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: user.value?.email ?? "Operator",
      type: "label",
    },
  ],
  [
    {
      label: "Sign out",
      icon: "i-lucide-log-out",
      onSelect: async () => {
        await signOut();
      },
    },
  ],
]);
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible resizable :min-size="10" :default-size="18">
      <template #header="{ collapsed }">
        <NuxtLink
          to="/"
          aria-label="Store Monitor home"
          class="flex w-full items-center gap-2.5 overflow-hidden py-1"
          :class="collapsed ? 'justify-center' : ''"
        >
          <div
            class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-inverted dark:bg-elevated"
          >
            <img src="/store-monitor-mark.png" width="24" height="24" alt="" />
          </div>
          <div v-if="!collapsed" class="min-w-0">
            <p class="truncate text-sm font-semibold text-highlighted">Store Monitor</p>
            <p class="truncate text-xs text-muted">CCTV + Decision Model</p>
          </div>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu :collapsed="collapsed" :items="navItems" orientation="vertical" tooltip />
      </template>

      <template #footer="{ collapsed }">
        <UDropdownMenu
          v-if="user"
          :items="userMenuItems"
          :content="{ align: 'start', side: 'top' }"
          :ui="{ content: collapsed ? 'w-52' : 'w-(--reka-dropdown-menu-trigger-width)' }"
        >
          <UButton
            color="neutral"
            variant="ghost"
            class="w-full"
            :class="collapsed ? 'justify-center px-0' : 'justify-between'"
          >
            <template #leading>
              <UAvatar :alt="user.name || user.email || 'Operator'" size="xs" />
            </template>

            <span v-if="!collapsed" class="flex min-w-0 flex-1 flex-col text-left">
              <span class="truncate text-sm font-medium text-highlighted">
                {{ user.name || "Operator" }}
              </span>
              <span class="truncate text-xs text-muted">
                {{ isAdmin ? "Administrator" : user.role || "Standard user" }}
              </span>
            </span>

            <template v-if="!collapsed" #trailing>
              <UIcon name="i-lucide-chevrons-up-down" class="size-4 text-muted" />
            </template>
          </UButton>
        </UDropdownMenu>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
