<script setup lang="ts">
definePageMeta({ layout: "empty" });

useHead({ title: "Sign in — Entrance Counter" });
</script>

<template>
  <main class="relative flex min-h-dvh items-center justify-center bg-muted/30 px-4 py-12">
    <div class="fixed top-4 right-4">
      <UColorModeButton />
    </div>

    <div class="w-full max-w-md space-y-6">
      <div class="flex items-center gap-3">
        <div
          class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-inverted dark:bg-elevated"
        >
          <img src="/entrance-counter-mark.png" width="32" height="32" alt="" />
        </div>
        <div>
          <h1 class="text-lg font-semibold text-highlighted">Entrance Counter</h1>
          <p class="text-xs text-muted">CCTV Traffic &amp; Daily Entry Operations</p>
        </div>
      </div>

      <AuthLoginForm />
    </div>
  </main>
</template>
