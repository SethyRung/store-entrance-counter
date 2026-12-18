import tailwindcss from "@tailwindcss/vite";

export default defineNuxtConfig({
  future: {
    compatibilityVersion: 4,
  },

  compatibilityDate: "2026-08-01",

  app: {
    head: {
      title: "Entrance Counter | CCTV Traffic & Automation",
    },
  },

  css: ["~/assets/css/main.css"],

  modules: ["@nuxt/ui", "@vueuse/nuxt", "@nuxt/test-utils/module"],

  runtimeConfig: {
    geminiApiKey: "",
  },

  vite: {
    plugins: [tailwindcss()],
  },
});
