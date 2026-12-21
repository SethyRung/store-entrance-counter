<script setup lang="ts">
const { user } = useUserSession();
const sessionOwner = computed(() => user.value?.id ?? "visitor");

useHead({
  htmlAttrs: {
    lang: "en",
  },
  meta: [
    { charset: "utf-8" },
    { name: "viewport", content: "width=device-width, initial-scale=1" },
  ],
});
</script>

<template>
  <UApp :toaster="{ position: 'top-right' }">
    <NuxtLayout>
      <NuxtPage :key="sessionOwner" />
    </NuxtLayout>
  </UApp>
</template>
