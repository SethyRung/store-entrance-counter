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

  modules: [
    "@nuxt/ui",
    "@vueuse/nuxt",
    "@nuxthub/core",
    "@nuxtjs/better-auth",
    "@nuxt/test-utils/module",
  ],

  hub: {
    blob: true,
    db: {
      dialect: "postgresql",
      driver: (["postgres-js", "node-postgres", "pglite", "neon-http"] as const).find(
        (driver) => driver === process.env.DATABASE_DRIVER,
      ),
      casing: "snake_case",
    },
  },

  runtimeConfig: {
    appSecret: "",
    admin: {
      email: "",
      password: "",
      name: "Administrator",
    },
  },

  auth: {
    schema: { casing: "snake_case" },
    redirects: { login: "/auth", guest: "/", authenticated: "/", logout: "/auth" },
  },

  routeRules: {
    "/": { auth: "user" },
    "/analyze": { auth: "user" },
    "/entries": { auth: "user" },
    "/settings": { auth: "user" },
    "/auth": { auth: "guest" },
  },

  vite: {
    plugins: [tailwindcss()],
  },
});
