<script setup lang="ts">
import type { TabsItem } from "@nuxt/ui";

definePageMeta({ layout: "empty" });

useHead({ title: "Sign in — Entrance Counter" });

const activeTab = ref("sign_in");

const items: TabsItem[] = [
  { label: "Sign in", value: "sign_in", slot: "sign_in" as const },
  { label: "Create account", value: "sign_up", slot: "sign_up" as const },
];
</script>

<template>
  <main class="relative flex min-h-dvh items-center justify-center bg-muted/30 px-4 py-12">
    <div class="fixed top-4 right-4">
      <UColorModeButton />
    </div>

    <div class="w-full max-w-md space-y-6">
      <div class="flex items-center gap-3">
        <div
          class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"
        >
          <UIcon name="i-lucide-scan-eye" class="size-5.5" />
        </div>
        <div>
          <h1 class="text-lg font-semibold text-highlighted">Entrance Counter</h1>
          <p class="text-xs text-muted">CCTV Traffic &amp; Daily Entry Operations</p>
        </div>
      </div>

      <UTabs
        v-model="activeTab"
        :items="items"
        :unmount-on-hide="false"
        color="primary"
        class="w-full"
      >
        <template #sign_in>
          <div class="pt-3">
            <AuthLoginForm />
          </div>
        </template>

        <template #sign_up>
          <div class="pt-3">
            <AuthSignupForm @success="activeTab = 'sign_in'" />
          </div>
        </template>
      </UTabs>
    </div>
  </main>
</template>
